"""JWT authentication that honours revocation.

simplejwt's own `JWTAuthentication` accepts any token whose signature verifies and
whose user row is active. This closes two holes in that, and adds one rule:

  * A token issued before the user's sessions were revoked keeps working until it
    expires. The `tv` claim is compared against `User.token_version`, so bumping
    the version rejects every outstanding token for that user on the next request.

  * A refresh token presented as if it were an access token would authenticate,
    because both are signed with the same key and carry the same claims. The token
    type is checked explicitly.

  * A user still on a temporary password an administrator gave them is let do
    nothing but change it (and see who they are, or sign out). It is checked
    for every request, admin pages and users list included. The front end
    shows only the change-password screen, but the API is what enforces it.

None of the checks costs a query: `get_user` already loads the row.
"""
from rest_framework.exceptions import PermissionDenied
from rest_framework_simplejwt.authentication import JWTAuthentication
from rest_framework_simplejwt.exceptions import AuthenticationFailed, InvalidToken

from .services.tokens import VERSION_CLAIM


# What a user who must change their password may still call: their own session's
# endpoints (who am I, change password, sign out, refresh, a password link). Every
# one of them is about the account itself; none reads or changes the loan book.
PASSWORD_CHANGE_ALLOWED_PREFIX = "auth/"


class PasswordChangeRequired(PermissionDenied):
    default_detail = "Change your temporary password before you carry on."
    default_code = "password_change_required"


class RevocableJWTAuthentication(JWTAuthentication):
    def authenticate(self, request):
        result = super().authenticate(request)
        if result is not None and getattr(result[0], "must_change_password", False):
            path = request.path.split("/api/", 1)[-1].strip("/")
            if not path.startswith(PASSWORD_CHANGE_ALLOWED_PREFIX):
                raise PasswordChangeRequired()
        return result

    def get_user(self, validated_token):
        if validated_token.get("token_type") not in (None, "access"):
            # A refresh token is a credential for /api/auth/refresh, not a bearer
            # token for the API.
            raise InvalidToken("Use an access token, not a refresh token.")

        user = super().get_user(validated_token)

        presented = validated_token.get(VERSION_CLAIM)
        current = getattr(user, "token_version", 0)
        # A token minted before this claim existed has no version. Treating it as
        # stale would sign everyone out on deploy, so `None` is accepted and only a
        # MISMATCH is rejected.
        if presented is not None and presented != current:
            raise AuthenticationFailed(
                "This session has been signed out. Please sign in again.", code="session_revoked")
        return user

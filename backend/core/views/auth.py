"""Login, the current user, and user administration."""
from datetime import timedelta

from django.conf import settings
from django.contrib.auth import authenticate
from django.core import signing
from django.db import transaction
from django.utils import timezone
from rest_framework import status
from rest_framework.decorators import (
    api_view,
    authentication_classes,
    permission_classes,
    throttle_classes,
)
from rest_framework.permissions import AllowAny
from rest_framework.response import Response
from rest_framework.throttling import SimpleRateThrottle

from ..audit import audit
from ..exceptions import BusinessRuleError, NotFound
from ..models import RIGHT_DESCRIPTIONS, RIGHT_PRESETS, Branch, OrganisationSetting, Right, User
from ..permissions import IsAdmin
from ..serializers import (
    ChangePasswordSerializer,
    LoginSerializer,
    MfaCodeSerializer,
    MfaDisableSerializer,
    MfaLoginSerializer,
    PasswordForgotSerializer,
    PasswordLinkSerializer,
    PasswordLinkSetSerializer,
    RefreshSerializer,
    UserCreateSerializer,
    UserSerializer,
    UserUpdateSerializer,
)
from ..services import password_links, tokens, totp


class LoginThrottle(SimpleRateThrottle):
    """Sign-in attempts per calling address (THROTTLE_LOGIN, 20 a minute).

    Not ScopedRateThrottle: that one takes its scope from the view's
    `throttle_scope`, which a function view does not have, so it let every
    request through and this limit never applied."""
    scope = "login"

    def get_cache_key(self, request, view):
        return self.cache_format % {"scope": self.scope, "ident": self.get_ident(request)}


class PasswordForgotThrottle(LoginThrottle):
    """"Forgot your password?" per calling address (THROTTLE_PASSWORD_RESET, 10 an
    hour): each request can send an SMS, which costs money and annoys its owner."""
    scope = "password_reset"


def _register_failure(user: User | None) -> None:
    """Count a bad password and lock the account once the limit is reached."""
    if user is None:
        return
    user.failed_login_attempts += 1
    if user.failed_login_attempts >= settings.LOGIN_MAX_ATTEMPTS:
        user.locked_until = timezone.now() + timedelta(minutes=settings.LOGIN_LOCKOUT_MINUTES)
        user.failed_login_attempts = 0
        audit(None, "lockout", "user", user.id,
              f"{user.username} locked for {settings.LOGIN_LOCKOUT_MINUTES} minutes")
    user.save(update_fields=["failed_login_attempts", "locked_until"])


@api_view(["POST"])
# No authentication: a stale token left in the browser must not turn this
# public call into a 401 ("your session has expired") before it is even read.
@authentication_classes([])
@permission_classes([AllowAny])
@throttle_classes([LoginThrottle])
@transaction.atomic
def login(request):
    """Accepts JSON or form-encoded username/password and returns a bearer token.

    Repeated bad passwords lock the account for a while, so a stolen username is
    not enough to grind through a password list.
    """
    body = LoginSerializer(data=request.data)
    body.is_valid(raise_exception=True)
    username = body.validated_data["username"]
    password = body.validated_data["password"]

    existing = User.objects.filter(username=username).first()
    if existing and existing.is_locked:
        # Only someone with the right password learns that the account is locked;
        # anyone else gets the reply an unknown username gets, so the lockout
        # cannot be used to find out which usernames exist.
        if not existing.check_password(password):
            return Response({"detail": "Incorrect username or password"},
                            status=status.HTTP_401_UNAUTHORIZED)
        minutes = max(1, int((existing.locked_until - timezone.now()).total_seconds() // 60) + 1)
        return Response(
            {"detail": f"Too many failed sign-in attempts. Try again in {minutes} minute(s), "
                       f"or ask an administrator to unlock the account."},
            status=status.HTTP_403_FORBIDDEN)

    user = authenticate(request, username=username, password=password)
    if user is None:
        # Distinguish a disabled account from bad credentials, as the old API did.
        if existing and not existing.is_active and existing.check_password(password):
            return Response({"detail": "User account is disabled"},
                            status=status.HTTP_403_FORBIDDEN)
        _register_failure(existing)
        return Response({"detail": "Incorrect username or password"},
                        status=status.HTTP_401_UNAUTHORIZED)
    if not user.is_active:
        return Response({"detail": "User account is disabled"}, status=status.HTTP_403_FORBIDDEN)

    if user.mfa_enabled:
        # The password was right, but the account is not signed in until the code
        # is. The failure count is left alone until then, so guessing codes counts
        # towards the lockout like guessing passwords does.
        return Response({"mfa_required": True, "mfa_token": _mfa_token(user)})
    return _signed_in(user)


MFA_SALT = "lms.mfa-login"
MFA_TOKEN_SECONDS = 300


def _mfa_token(user: User) -> str:
    """Proof that the password step passed, good for five minutes and one user.

    Carries the token version, so ending every session (or a password change)
    between the two steps also ends a half-finished sign-in.
    """
    return signing.dumps({"uid": user.id, "tv": user.token_version}, salt=MFA_SALT)


def _signed_in(user: User) -> Response:
    if user.failed_login_attempts or user.locked_until:
        user.failed_login_attempts = 0
        user.locked_until = None
        user.save(update_fields=["failed_login_attempts", "locked_until"])
    audit(user, "login", "user", user.id, "with an authenticator code" if user.mfa_enabled else None)
    return Response({**tokens.issue(user), "user": UserSerializer(user).data})


@api_view(["POST"])
# No authentication: a stale token left in the browser must not turn this
# public call into a 401 ("your session has expired") before it is even read.
@authentication_classes([])
@permission_classes([AllowAny])
@throttle_classes([LoginThrottle])
@transaction.atomic
def login_verify(request):
    """The second step: the six-digit code from the user's authenticator app."""
    body = MfaLoginSerializer(data=request.data)
    body.is_valid(raise_exception=True)
    try:
        claim = signing.loads(body.validated_data["mfa_token"], salt=MFA_SALT,
                              max_age=MFA_TOKEN_SECONDS)
    except signing.BadSignature:
        return Response({"detail": "That sign-in has expired. Enter your password again."},
                        status=status.HTTP_401_UNAUTHORIZED)

    user = User.objects.select_for_update().filter(pk=claim.get("uid")).first()
    if user is None or not user.is_active:
        return Response({"detail": "User account is disabled"}, status=status.HTTP_403_FORBIDDEN)
    if user.is_locked:
        return Response({"detail": "Too many failed sign-in attempts. Ask an administrator to "
                                   "unlock the account."}, status=status.HTTP_403_FORBIDDEN)
    if claim.get("tv") != user.token_version or not user.mfa_enabled:
        return Response({"detail": "That sign-in has expired. Enter your password again."},
                        status=status.HTTP_401_UNAUTHORIZED)

    step = totp.verify(user.mfa_secret, body.validated_data["code"], user.mfa_last_step)
    if step is None:
        _register_failure(user)
        return Response({"detail": "That code is not right, or has already been used. Codes "
                                   "change every thirty seconds."},
                        status=status.HTTP_401_UNAUTHORIZED)
    user.mfa_last_step = step
    user.save(update_fields=["mfa_last_step"])
    return _signed_in(user)


# ---------------------------------------------------------------- two-factor enrolment
@api_view(["POST"])
def mfa_setup(request):
    """Start enrolling: a fresh secret, shown once as a QR code and a setup key.

    It does nothing until `mfa_enable` confirms a code from it, so a setup that is
    abandoned halfway cannot lock anyone out.
    """
    user = request.user
    if user.mfa_enabled:
        raise BusinessRuleError("Two-factor sign-in is already on. Turn it off first to move it "
                                "to a new phone.")
    user.mfa_secret = totp.new_secret()
    user.mfa_last_step = None
    user.save(update_fields=["mfa_secret", "mfa_last_step"])
    issuer = OrganisationSetting.load().name or "LMS"
    return Response({"secret": user.mfa_secret,
                     "otpauth_uri": totp.provisioning_uri(user.mfa_secret, user.username, issuer)})


@api_view(["POST"])
def mfa_enable(request):
    body = MfaCodeSerializer(data=request.data)
    body.is_valid(raise_exception=True)
    user = request.user
    if user.mfa_enabled:
        raise BusinessRuleError("Two-factor sign-in is already on")
    if not user.mfa_secret:
        raise BusinessRuleError("Start the setup first")
    step = totp.verify(user.mfa_secret, body.validated_data["code"], user.mfa_last_step)
    if step is None:
        raise BusinessRuleError("That code does not match. Check the phone's clock is right and "
                                "try the code showing now.")
    with transaction.atomic():
        user.mfa_enabled = True
        user.mfa_last_step = step
        user.save(update_fields=["mfa_enabled", "mfa_last_step"])
        audit(user, "enable_mfa", "user", user.id, user.username)
    return Response(UserSerializer(user).data)


@api_view(["POST"])
def mfa_disable(request):
    """Turning it off takes the password and a current code: both factors, so a
    browser left signed in is not enough to remove the second one."""
    body = MfaDisableSerializer(data=request.data)
    body.is_valid(raise_exception=True)
    user = request.user
    if not user.mfa_enabled:
        raise BusinessRuleError("Two-factor sign-in is not on")
    if not user.check_password(body.validated_data["password"]):
        raise BusinessRuleError("Your password is not correct")
    if totp.verify(user.mfa_secret, body.validated_data["code"], user.mfa_last_step) is None:
        raise BusinessRuleError("That code is not right, or has already been used")
    with transaction.atomic():
        user.mfa_enabled = False
        user.mfa_secret = None
        user.mfa_last_step = None
        user.save(update_fields=["mfa_enabled", "mfa_secret", "mfa_last_step"])
        audit(user, "disable_mfa", "user", user.id, user.username)
    return Response(UserSerializer(user).data)


@api_view(["POST"])
# No authentication: a stale token left in the browser must not turn this
# public call into a 401 ("your session has expired") before it is even read.
@authentication_classes([])
@permission_classes([AllowAny])
@throttle_classes([LoginThrottle])
def refresh(request):
    """Exchange a refresh token for a new pair.

    AllowAny because the whole point is to be callable once the access token has
    expired; the refresh token is the credential. Throttled on the login scope, so
    it cannot be used to grind.

    Every reason a session should be over is checked here, because a verified
    signature is not an answer to "should this person still be signed in": the
    token may have been revoked, the account may have been disabled or locked, and
    the user's whole session set may have been ended since.
    """
    body = RefreshSerializer(data=request.data)
    body.is_valid(raise_exception=True)

    try:
        token = tokens.parse_refresh(body.validated_data["refresh_token"])
    except tokens.TokenError:
        return Response({"detail": "Your session has expired. Please sign in again."},
                        status=status.HTTP_401_UNAUTHORIZED)

    if tokens.is_revoked(token.get("jti")):
        # Already used or signed out. Rotation means a replayed token is either a
        # stale client or a stolen one; both get the same answer.
        return Response({"detail": "This session has been signed out. Please sign in again."},
                        status=status.HTTP_401_UNAUTHORIZED)

    user = tokens.user_for(token)
    if user is None or not user.is_active:
        return Response({"detail": "User account is disabled"},
                        status=status.HTTP_403_FORBIDDEN)
    if user.is_locked:
        return Response({"detail": "This account is locked. Ask an administrator to unlock it."},
                        status=status.HTTP_403_FORBIDDEN)
    if token.get(tokens.VERSION_CLAIM) not in (None, user.token_version):
        return Response({"detail": "This session has been signed out. Please sign in again."},
                        status=status.HTTP_401_UNAUTHORIZED)

    with transaction.atomic():
        # Rotate: the presented token is retired as the new pair is issued, so a
        # refresh token is good for exactly one use. The check above can be passed
        # by two requests at once; only the one whose retirement is the first to
        # be written gets a new pair.
        if not tokens.revoke(token, user, "rotated on refresh"):
            payload = None
        else:
            payload = tokens.issue(user)
    if payload is None:
        return Response({"detail": "This session has been signed out. Please sign in again."},
                        status=status.HTTP_401_UNAUTHORIZED)
    payload["user"] = UserSerializer(user).data
    return Response(payload)


@api_view(["POST"])
def logout(request):
    """End this session. The user's other devices stay signed in.

    The access token keeps working until it expires — nothing can recall a signed
    JWT — which is why its lifetime is thirty minutes rather than eight hours. Use
    `sign-out-everywhere` when that is not good enough.

    Answers 200 even when the token presented was already unusable: a sign-out that
    fails leaves the user signed in, which is the worse outcome.
    """
    body = RefreshSerializer(data=request.data, partial=True)
    body.is_valid(raise_exception=True)
    presented = body.validated_data.get("refresh_token")
    retired = False
    if presented:
        try:
            retired = tokens.revoke(tokens.parse_refresh(presented), request.user, "signed out")
        except tokens.TokenError:
            retired = False
    audit(request.user, "logout", "user", request.user.id,
          request.user.username + ("" if retired else " (no usable refresh token presented)"))
    return Response({"detail": "Signed out.", "refresh_token_retired": retired})


@api_view(["POST"])
def sign_out_everywhere(request):
    """End every session this user has, on every device, immediately.

    Bumps the token version, so access tokens already in flight are refused on
    their next request rather than at the end of their thirty minutes.
    """
    with transaction.atomic():
        version = tokens.revoke_all(request.user, "signed out everywhere")
        audit(request.user, "sign_out_everywhere", "user", request.user.id,
              f"{request.user.username} (token version now {version})")
    return Response({"detail": "Signed out on every device. Sign in again to continue."})


@api_view(["POST"])
def change_password(request):
    """Any signed-in user can change their own password."""
    # The request goes in the context so the password policy can refuse a password
    # that is the user's own username.
    body = ChangePasswordSerializer(data=request.data, context={"request": request})
    body.is_valid(raise_exception=True)
    user = request.user
    if not user.check_password(body.validated_data["current_password"]):
        raise BusinessRuleError("Your current password is not correct")
    new_password = body.validated_data["new_password"]
    if user.check_password(new_password):
        raise BusinessRuleError("The new password must be different from the current one")
    with transaction.atomic():
        user.set_password(new_password)
        # Their own choice now, so the temporary one an administrator gave is gone.
        user.must_change_password = False
        user.save(update_fields=["password", "must_change_password"])
        # A password change that leaves the old sessions working is not a password
        # change: the usual reason for one is that the old password is compromised.
        tokens.revoke_all(user, "password changed")
        audit(user, "change_password", "user", user.id, user.username)
    fresh = tokens.issue(user)
    return Response({
        "detail": "Password changed. Every other device has been signed out.",
        # The caller's own token was just invalidated too, so hand back a new pair
        # rather than bouncing them to the sign-in screen for doing the right thing.
        **fresh,
        "user": UserSerializer(user).data,
    })


@api_view(["GET"])
def me(request):
    return Response(UserSerializer(request.user).data)


@api_view(["GET"])
def rights(request):
    """The access rights an administrator can grant, and the old roles' sets of
    them as starting points. Any signed-in user may read it: it is the names of
    the rights, so My account can show a user their own."""
    return Response({
        "rights": [{"code": r.value, "label": r.label, "description": RIGHT_DESCRIPTIONS[r]}
                   for r in Right],
        "presets": [{"code": code, "label": code.replace("_", " ").capitalize(),
                     "rights": [r.value for r in held]}
                    for code, held in RIGHT_PRESETS.items()],
        "default_approval_limit": OrganisationSetting.load().officer_approval_limit,
    })


@api_view(["GET", "POST"])
@permission_classes([IsAdmin])
def users(request):
    if request.method == "GET":
        return Response(UserSerializer(User.objects.order_by("id"), many=True).data)

    body = UserCreateSerializer(data=request.data)
    body.is_valid(raise_exception=True)
    with transaction.atomic():
        user = body.save()
        audit(request.user, "create", "user", user.id,
              f"{user.username} ({user.role}; rights: {', '.join(user.effective_rights()) or 'none'})")
    data = UserSerializer(user).data
    if not user.has_usable_password():
        data["password_link"] = _issue_link(request, user)
    return Response(data, status=status.HTTP_201_CREATED)


def _issue_link(request, user: User) -> dict:
    """Make a link for the user to choose a password, try to send it, and hand it
    to the administrator either way: until email or SMS is connected, they pass it
    on themselves. An invitation until the user has a password, a reset after."""
    kind = password_links.RESET if user.has_usable_password() else password_links.INVITE
    url = password_links.link_for(user, kind, request)
    delivery = password_links.deliver(user, kind, url)
    audit(request.user, "password_link", "user", user.id,
          f"{kind} link for {user.username}: {delivery['note']}")
    return {"url": url, "kind": kind, "expires_in": password_links.describe_lifetime(kind),
            **delivery}


@api_view(["POST"])
@permission_classes([IsAdmin])
def user_password_link(request, user_id: int):
    """The administrator's "send a password link" for one user."""
    user = User.objects.filter(pk=user_id).first()
    if not user:
        raise NotFound("User not found")
    if not user.is_active:
        raise BusinessRuleError("This account is disabled. Make it active first.")
    return Response(_issue_link(request, user))


FORGOT_COOLDOWN_SECONDS = 300
FORGOT_ANSWER = ("If that matches an account with an email address or phone number on file, a "
                 "link to choose a new password is on its way. It expires in {valid}. If nothing "
                 "arrives, ask your administrator.")


@api_view(["POST"])
# No authentication: a stale token left in the browser must not turn this
# public call into a 401 ("your session has expired") before it is even read.
@authentication_classes([])
@permission_classes([AllowAny])
@throttle_classes([PasswordForgotThrottle])
def password_forgot(request):
    """"Forgot your password?": a reset link to the account's own email or phone.

    The answer is the same whether or not anything matched, so the page cannot be
    used to find out which usernames or addresses exist. One link per account per
    five minutes, so it cannot be used to flood someone's phone either.
    """
    from django.core.cache import cache
    from django.db.models import Q

    body = PasswordForgotSerializer(data=request.data)
    body.is_valid(raise_exception=True)
    identifier = body.validated_data["identifier"].strip()
    answer = {"detail": FORGOT_ANSWER.format(
        valid=password_links.describe_lifetime(password_links.RESET))}
    if not identifier:
        return Response(answer)

    matches = User.objects.filter(Q(username__iexact=identifier) | Q(email__iexact=identifier),
                                  is_active=True)[:3]
    for user in matches:
        if not cache.add(f"password-forgot:{user.id}", 1, FORGOT_COOLDOWN_SECONDS):
            continue
        # A reset, even for someone never set up: the invitation is the
        # administrator's to send, with its longer lifetime.
        url = password_links.link_for(user, password_links.RESET, request)
        delivery = password_links.deliver(user, password_links.RESET, url)
        audit(None, "password_forgot", "user", user.id,
              f"{user.username}: {delivery['note']}")
    return Response(answer)


@api_view(["POST"])
# No authentication: a stale token left in the browser must not turn this
# public call into a 401 ("your session has expired") before it is even read.
@authentication_classes([])
@permission_classes([AllowAny])
@throttle_classes([LoginThrottle])
def password_link_check(request):
    """Who a link is for, so the page can greet them before they type anything."""
    body = PasswordLinkSerializer(data=request.data)
    body.is_valid(raise_exception=True)
    try:
        user, kind = password_links.check_token(body.validated_data["token"])
    except password_links.LinkError as exc:
        return Response({"detail": str(exc)}, status=status.HTTP_400_BAD_REQUEST)
    return Response({"username": user.username, "full_name": user.full_name, "kind": kind})


@api_view(["POST"])
# No authentication: a stale token left in the browser must not turn this
# public call into a 401 ("your session has expired") before it is even read.
@authentication_classes([])
@permission_classes([AllowAny])
@throttle_classes([LoginThrottle])
def password_link_set(request):
    """Choose the password. The link is spent by it, every session the account
    had is ended, and any lockout is cleared. Two-factor sign-in stays as it was."""
    from django.contrib.auth.password_validation import validate_password
    from django.core.exceptions import ValidationError as DjangoValidationError

    body = PasswordLinkSetSerializer(data=request.data)
    body.is_valid(raise_exception=True)
    with transaction.atomic():
        try:
            # Locked, so two tabs submitting the same link cannot both succeed.
            user, kind = password_links.check_token(body.validated_data["token"],
                                                    for_update=True)
        except password_links.LinkError as exc:
            return Response({"detail": str(exc)}, status=status.HTTP_400_BAD_REQUEST)
        password = body.validated_data["password"]
        try:
            validate_password(password, user=user)
        except DjangoValidationError as exc:
            return Response({"detail": " ".join(exc.messages), "password": list(exc.messages)},
                            status=status.HTTP_400_BAD_REQUEST)
        user.set_password(password)
        user.must_change_password = False
        user.failed_login_attempts = 0
        user.locked_until = None
        user.save(update_fields=["password", "must_change_password", "failed_login_attempts",
                                 "locked_until"])
        tokens.revoke_all(user, "password set from a link")
        audit(user, "password_set_by_link", "user", user.id, f"{user.username} ({kind})")
    return Response({"detail": "Your password is set. Sign in with it now.",
                     "username": user.username})


@api_view(["PATCH"])
@permission_classes([IsAdmin])
def user_detail(request, user_id: int):
    user = User.objects.filter(pk=user_id).first()
    if not user:
        raise NotFound("User not found")
    body = UserUpdateSerializer(data=request.data, partial=True,
                                context={"target_user": user})
    body.is_valid(raise_exception=True)
    data = dict(body.validated_data)
    password = data.pop("password", None)
    unlock = data.pop("unlock", False)
    reset_mfa = data.pop("reset_mfa", False)
    branch_id = data.pop("branch_id", "missing")

    if user == request.user and data.get("is_active") is False:
        raise BusinessRuleError("You cannot disable your own account")
    if user == request.user and data.get("role") and data["role"] != user.role:
        raise BusinessRuleError("You cannot change your own role")

    if branch_id != "missing":
        if branch_id and not Branch.objects.filter(pk=branch_id).exists():
            raise NotFound("Branch not found")
        user.branch_id = branch_id

    # Disabling an account, changing someone's role, or resetting their password
    # must take effect now, not whenever their access token happens to expire.
    # Without this a dismissed employee keeps posting for up to thirty minutes, and
    # a demoted one keeps the permissions of the role they just lost.
    revoke_reasons = []
    if password:
        revoke_reasons.append("password reset by an administrator")
    if data.get("is_active") is False:
        revoke_reasons.append("account disabled")
    if data.get("role") and data["role"] != user.role:
        revoke_reasons.append(f"role changed from {user.role} to {data['role']}")
    # Rights are read from the user's row on every request, so a change takes effect
    # at once without ending anyone's session. The audit row says what changed.
    rights_note = ""
    if "rights" in data:
        before, after = set(user.rights or []), set(data["rights"])
        granted, removed = sorted(after - before), sorted(before - after)
        rights_note = "".join([f" granted: {', '.join(granted)}." if granted else "",
                               f" removed: {', '.join(removed)}." if removed else ""])

    with transaction.atomic():
        if password:
            user.set_password(password)
            # The administrator knows it, so the user must replace it at sign-in;
            # an administrator setting their own has nobody else who knows it.
            user.must_change_password = user != request.user
        if unlock:
            user.locked_until = None
            user.failed_login_attempts = 0
        if reset_mfa:
            # A lost phone. The user signs in with their password alone until they
            # set up a new one; the audit row is the record that it was turned off.
            user.mfa_enabled = False
            user.mfa_secret = None
            user.mfa_last_step = None
        for key, value in data.items():
            setattr(user, key, value)
        user.save()
        if revoke_reasons:
            tokens.revoke_all(user, "; ".join(revoke_reasons))

        changed = (list(data) + (["password"] if password else []) + (["unlock"] if unlock else [])
                   + (["two-factor reset"] if reset_mfa else []))
        audit(request.user, "update", "user", user.id,
              str(changed) + rights_note + (f" — sessions ended ({'; '.join(revoke_reasons)})"
                              if revoke_reasons else ""))
    return Response(UserSerializer(user).data)

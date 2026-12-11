"""Links that let a member of staff choose their own password.

Two kinds, one mechanism:

  * an invitation, made when an administrator adds a user, good for three days;
  * a reset, from "Forgot your password?" or the administrator's button, good for
    an hour.

A link is a signed token, not a row: it names the user and carries a fingerprint
of their current password hash and token version. Setting a password changes the
hash, so a link works exactly once, and any later password change or "sign out
everywhere" voids every link already sent. Nothing about it is stored, so there is
no table of live reset links to leak.

Links are delivered straight through the gateway, never through the outbox: the
outbox is readable by anyone with the messaging right and keeps message bodies, and
a password link in it would let them take over the account. For the same reason a
console or file backend is not handed one (it would write the link into a log);
the administrator copies the link from the screen instead.

A reset does not touch two-factor sign-in: the link sets the password, and the
authenticator code is still asked for at sign-in.
"""
import hashlib
from types import SimpleNamespace
from urllib.parse import urlsplit

from django.conf import settings
from django.core import signing

from ..models import NotificationChannel, OrganisationSetting, User

INVITE = "invite"
RESET = "reset"
SALTS = {INVITE: "lms.password-link.invite", RESET: "lms.password-link.reset"}
PRETEND_BACKENDS = {"console", "file", "off"}


def lifetime_seconds(kind: str) -> int:
    if kind == INVITE:
        return int(getattr(settings, "PASSWORD_INVITE_HOURS", 72)) * 3600
    return int(getattr(settings, "PASSWORD_RESET_MINUTES", 60)) * 60


def describe_lifetime(kind: str) -> str:
    seconds = lifetime_seconds(kind)
    if seconds % 86400 == 0:
        days = seconds // 86400
        return f"{days} day{'s' if days != 1 else ''}"
    if seconds % 3600 == 0:
        hours = seconds // 3600
        return f"{hours} hour{'s' if hours != 1 else ''}"
    minutes = seconds // 60
    return f"{minutes} minute{'s' if minutes != 1 else ''}"


def _fingerprint(user: User) -> str:
    # The password hash already includes a random salt; hashing it again keeps
    # even a piece of it out of the URL.
    return hashlib.sha256(f"{user.password}|{user.token_version}".encode()).hexdigest()[:20]


def make_token(user: User, kind: str) -> str:
    return signing.dumps({"u": user.id, "f": _fingerprint(user)}, salt=SALTS[kind],
                         compress=True)


class LinkError(Exception):
    """The link cannot be used. The message is safe to show to whoever holds it."""


def check_token(token: str, *, for_update: bool = False) -> tuple[User, str]:
    """The user and kind a token is good for, or LinkError saying why not."""
    token = (token or "").strip()
    for kind, salt in SALTS.items():
        try:
            claim = signing.loads(token, salt=salt, max_age=lifetime_seconds(kind))
        except signing.SignatureExpired:
            raise LinkError(_expired(kind))
        except signing.BadSignature:
            continue
        users = User.objects.select_for_update() if for_update else User.objects
        user = users.filter(pk=claim.get("u")).first()
        if user is None or not user.is_active:
            raise LinkError("This link is no longer valid. Ask your administrator for a new one.")
        if claim.get("f") != _fingerprint(user):
            raise LinkError("This link has already been used, or the password has been changed "
                            "since it was sent. Ask for a new one.")
        return user, kind
    raise LinkError("This link is not valid. Check it was copied in full, or ask for a new one.")


def _expired(kind: str) -> str:
    if kind == INVITE:
        return "This invitation has expired. Ask your administrator to send a new one."
    return "This link has expired. Ask for a new one from the sign-in page."


def site_url(request=None) -> str:
    """Where people open the system, for building links.

    PUBLIC_URL when set; otherwise, in production, https:// and the first name in
    ALLOWED_HOSTS. Never the request's Host header there: an attacker asking for
    someone else's reset could otherwise have the link point at their own site.
    Only on a development machine is the caller's own origin used.
    """
    configured = (getattr(settings, "PUBLIC_URL", "") or "").strip().rstrip("/")
    if configured:
        return configured
    hosts = [h for h in settings.ALLOWED_HOSTS if h and "*" not in h and not h.startswith(".")]
    if not settings.DEBUG and hosts:
        return f"https://{hosts[0]}"
    if request is not None:
        origin = request.headers.get("Origin") or ""
        if origin and urlsplit(origin).hostname in ("localhost", "127.0.0.1", "[::1]", "::1"):
            return origin.rstrip("/")
        return request.build_absolute_uri("/").rstrip("/")
    return "http://localhost:5173"


def link_for(user: User, kind: str, request=None) -> str:
    # In the fragment, not the query string: a fragment never reaches the server,
    # so the token stays out of access logs and Referer headers.
    return f"{site_url(request)}/set-password#{make_token(user, kind)}"


def _wording(user: User, kind: str, url: str) -> tuple[str, str]:
    org = OrganisationSetting.load().name or "The loan system"
    valid = describe_lifetime(kind)
    if kind == INVITE:
        subject = f"{org}: set up your account"
        body = (f"{org}: an account has been made for you in the loan system "
                f"(username {user.username}). Choose your password here: {url} "
                f"The link works once and expires in {valid}.")
    else:
        subject = f"{org}: reset your password"
        body = (f"{org}: to choose a new password for {user.username}, open {url} "
                f"The link works once and expires in {valid}. If you did not ask for "
                f"this, ignore it; your password has not changed.")
    return subject, body


def deliver(user: User, kind: str, url: str) -> dict:
    """Send the link by email, else SMS, if either really delivers. Says what
    happened, for the administrator's screen; never raises for a failed send."""
    from . import gateways
    from .notifications import test_recipient

    options = []
    if user.email and "@" in user.email:
        options.append((NotificationChannel.EMAIL, user.email,
                        settings.MESSAGE_EMAIL_BACKEND))
    if user.phone:
        options.append((NotificationChannel.SMS, user.phone, settings.MESSAGE_SMS_BACKEND))
    if not options:
        return {"sent": False, "channel": None, "to": None,
                "note": "They have no email address or phone number on file, so nothing was "
                        "sent. Give them the link yourself."}
    live = [o for o in options if o[2] not in PRETEND_BACKENDS]
    if not live:
        return {"sent": False, "channel": None, "to": None,
                "note": "Email and SMS are not connected on this server yet, so nothing was "
                        "sent. Give them the link yourself."}

    subject, body = _wording(user, kind, url)
    problems = []
    for channel, address, _name in live:
        target = test_recipient(channel)
        if target == "":
            problems.append(f"{channel}: test mode is on with no test address")
            continue
        message = SimpleNamespace(
            id=0, channel=channel, to_address=target or address, body=body,
            subject=subject, kind=f"password_{kind}", template_vars={},
            get_kind_display=lambda: subject)
        try:
            result = gateways.backend_for(channel).send(message)
        except Exception as exc:  # a misconfigured gateway: report, do not crash
            problems.append(f"{channel}: {exc}")
            continue
        if result.ok:
            return {"sent": True, "channel": channel, "to": target or address,
                    "test_mode": bool(target),
                    "note": (f"Test mode: sent to {target} instead of {address}." if target
                             else f"Sent by {'email' if channel == 'email' else 'SMS'} "
                                  f"to {address}.")}
        problems.append(f"{channel}: {result.error}")
    return {"sent": False, "channel": None, "to": None,
            "note": "Could not send it (" + "; ".join(problems) + "). Give them the link "
                    "yourself."}

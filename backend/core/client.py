"""Who is on the other end of a request."""
from rest_framework.throttling import BaseThrottle


def client_ip(request) -> str | None:
    """The client's address, for evidence (e-signatures, portal sessions, online
    applications). Behind nginx, and Cloudflare in production, REMOTE_ADDR is the
    nearest proxy, so this reads X-Forwarded-For past exactly REST_FRAMEWORK's
    NUM_PROXIES, the same rule the rate limits count by. With NUM_PROXIES 0 (the
    default, no proxy) it is REMOTE_ADDR and the header, which anyone can write,
    is ignored."""
    return BaseThrottle().get_ident(request) or None

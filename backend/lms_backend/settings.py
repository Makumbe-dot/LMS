"""Django settings for the Loan Management System.

Configuration comes from backend/.env (see .env.example). The database is
SQL Server, reached through the mssql-django backend and the Microsoft ODBC
driver, so the schema is manageable from SQL Server Management Studio.
"""
import os
from datetime import timedelta
from pathlib import Path

from django.core.exceptions import ImproperlyConfigured
from dotenv import load_dotenv

BASE_DIR = Path(__file__).resolve().parent.parent
load_dotenv(BASE_DIR / ".env")


def env(key: str, default: str = "") -> str:
    return os.getenv(key, default)


def env_bool(key: str, default: bool = False) -> bool:
    return env(key, "1" if default else "0").strip().lower() in ("1", "true", "yes", "on")


def env_list(key: str, default: str = "") -> list[str]:
    return [p.strip() for p in env(key, default).split(",") if p.strip()]


def _pairs(raw: str) -> dict[str, str]:
    """"a=1|b=2" -> {"a": "1", "b": "2"}.

    Pipe-separated rather than comma, because an SMS gateway's fixed fields
    routinely contain commas (a sender id, a callback URL with a query string).
    """
    out = {}
    for chunk in raw.split("|"):
        if "=" in chunk:
            key, _, value = chunk.partition("=")
            if key.strip():
                out[key.strip()] = value.strip()
    return out


# ---------------------------------------------------------------- core
SECRET_KEY = env("SECRET_KEY", "django-insecure-change-me-in-production")
DEBUG = env_bool("DEBUG", True)
ALLOWED_HOSTS = env_list("ALLOWED_HOSTS", "localhost,127.0.0.1,[::1]")

APP_NAME = env("APP_NAME", "Loan Management System")
# The sign-in page lists the seed data's demo usernames and passwords only when
# this is on. Off by default: a live system must never print them.
SHOW_DEMO_LOGINS = env_bool("SHOW_DEMO_LOGINS", False)
CURRENCY = env("CURRENCY", "USD")
# A PNG or JPEG for the top of PDF statements and the loan agreement. The default
# is the Zinmad Capital monogram that ships with the code; a relative path is
# taken from this (backend) directory. Set it blank to print no logo.
STATEMENT_LOGO = env("STATEMENT_LOGO", "branding/zinmad-mark.png")

INSTALLED_APPS = [
    "django.contrib.admin",
    "django.contrib.auth",
    "django.contrib.contenttypes",
    "django.contrib.sessions",
    "django.contrib.messages",
    "django.contrib.staticfiles",
    "django.contrib.humanize",
    "rest_framework",
    "drf_spectacular",
    # NOT rest_framework_simplejwt.token_blacklist: its migration 0008 alters an
    # int column to bigint, which SQL Server refuses while a unique constraint
    # depends on that column ("ALTER TABLE ALTER COLUMN token_id failed"). The test
    # database is built by running migrations, so a migration that cannot run on
    # this backend would break the entire suite. Revocation is in core instead —
    # see core.models.RevokedToken and User.token_version.
    "corsheaders",
    "core",
]

MIDDLEWARE = [
    "corsheaders.middleware.CorsMiddleware",
    "django.middleware.security.SecurityMiddleware",
    # Serves STATIC_ROOT (the admin's and the browsable API's files) after
    # collectstatic, so gunicorn needs no web server beside it for them.
    "whitenoise.middleware.WhiteNoiseMiddleware",
    "django.contrib.sessions.middleware.SessionMiddleware",
    "django.middleware.common.CommonMiddleware",
    "django.middleware.csrf.CsrfViewMiddleware",
    "django.contrib.auth.middleware.AuthenticationMiddleware",
    "django.contrib.messages.middleware.MessageMiddleware",
    "django.middleware.clickjacking.XFrameOptionsMiddleware",
]

ROOT_URLCONF = "lms_backend.urls"
WSGI_APPLICATION = "lms_backend.wsgi.application"
ASGI_APPLICATION = "lms_backend.asgi.application"

# The React production build (frontend/dist) is served from here when present,
# so one Django process can serve both the API and the SPA.
FRONTEND_DIST = BASE_DIR.parent / "frontend" / "dist"

TEMPLATES = [
    {
        "BACKEND": "django.template.backends.django.DjangoTemplates",
        "DIRS": [FRONTEND_DIST] if FRONTEND_DIST.exists() else [],
        "APP_DIRS": True,
        "OPTIONS": {
            "context_processors": [
                "django.template.context_processors.request",
                "django.contrib.auth.context_processors.auth",
                "django.contrib.messages.context_processors.messages",
            ],
        },
    },
]

# ---------------------------------------------------------------- database
# SQL Server. Windows integrated authentication by default; set
# DB_TRUSTED_CONNECTION=0 plus DB_USER / DB_PASSWORD for a SQL login.
_extra_params = [f"TrustServerCertificate={'yes' if env_bool('DB_TRUST_SERVER_CERT', True) else 'no'}"]
if env_bool("DB_ENCRYPT", False):
    _extra_params.append("Encrypt=yes")

_db_options: dict = {
    "driver": env("DB_DRIVER", "ODBC Driver 17 for SQL Server"),
    "extra_params": ";".join(_extra_params),
    # Without this, every migration that adds a nullable column to a table with
    # rows is fine, but bulk inserts of many rows are much slower.
    "unicode_results": False,
}
if env_bool("DB_TRUSTED_CONNECTION", True):
    _db_options["trusted_connection"] = "yes"

# The engine is mssql-django with test-database cloning added, so that
# `manage.py test --parallel` works; see lms_backend/sqlserver/creation.py.
DATABASES = {
    "default": {
        "ENGINE": "lms_backend.sqlserver",
        "NAME": env("DB_NAME", "LMS"),
        "HOST": env("DB_HOST", r"localhost\SQLEXPRESS"),
        "PORT": env("DB_PORT", ""),
        "USER": env("DB_USER", ""),
        "PASSWORD": env("DB_PASSWORD", ""),
        "OPTIONS": _db_options,
        "CONN_MAX_AGE": int(env("DB_CONN_MAX_AGE", "60")),
        "TEST": {"NAME": env("DB_TEST_NAME", "LMS_test")},
    }
}

DEFAULT_AUTO_FIELD = "django.db.models.AutoField"

# Django's runner with a cheap password hasher under test; see the module.
TEST_RUNNER = "lms_backend.test_runner.TestRunner"

# ---------------------------------------------------------------- auth
AUTH_USER_MODEL = "core.User"

# Ten characters, not six, and not the username or a number. This is a system
# through which money leaves a building; six characters is a few hours of offline
# guessing. Overridable because an existing deployment's users have to be able to
# keep signing in until they next change it — the validators only run on a SET.
AUTH_PASSWORD_VALIDATORS = [
    {"NAME": "django.contrib.auth.password_validation.MinimumLengthValidator",
     "OPTIONS": {"min_length": int(env("PASSWORD_MIN_LENGTH", "10"))}},
    {"NAME": "django.contrib.auth.password_validation.CommonPasswordValidator"},
    {"NAME": "django.contrib.auth.password_validation.NumericPasswordValidator"},
    # user_attributes is spelled out because this project's User has `full_name`
    # rather than Django's first_name/last_name, so the default list would check
    # two fields that do not exist and miss the one that does.
    {"NAME": "django.contrib.auth.password_validation.UserAttributeSimilarityValidator",
     "OPTIONS": {"user_attributes": ("username", "full_name", "email")}},
]

# Django's admin at /admin/. Off when DEBUG is off unless asked for: its sign-in
# runs none of the API's controls (lockout, throttle, two-factor, temporary
# passwords, revocation) and writes nothing to the audit log, so on a public
# server it is a second, weaker front door. ADMIN_ENABLED=1 turns it on.
ADMIN_ENABLED = env_bool("ADMIN_ENABLED", DEBUG)

REST_FRAMEWORK = {
    "DEFAULT_AUTHENTICATION_CLASSES": [
        # Not simplejwt's own class: this one rejects a token whose version claim
        # no longer matches the user's, which is what makes revocation immediate.
        "core.authentication.RevocableJWTAuthentication",
    ]
    # A session (the admin's, or the browsable API's) only in development: it is
    # not revoked by "sign out everywhere", knows nothing of must_change_password,
    # and was never asked for a two-factor code.
    + (["rest_framework.authentication.SessionAuthentication"] if DEBUG else []),
    "DEFAULT_PERMISSION_CLASSES": ["rest_framework.permissions.IsAuthenticated"],
    # Money as a decimal string in every response, not only those built by a
    # serializer: see core/renderers.py.
    "DEFAULT_RENDERER_CLASSES": ["core.renderers.MoneyJSONRenderer"]
    + (["rest_framework.renderers.BrowsableAPIRenderer"] if DEBUG else []),
    "EXCEPTION_HANDLER": "core.exceptions.detail_exception_handler",
    "DEFAULT_SCHEMA_CLASS": "drf_spectacular.openapi.AutoSchema",
    # Money stays a string on the wire ("1234.56"), never a float, so cents
    # survive the trip to the browser intact.
    "COERCE_DECIMAL_TO_STRING": True,
    "UNAUTHENTICATED_USER": None,
    # Rate limits. The login endpoint is the one worth throttling hard.
    "DEFAULT_THROTTLE_CLASSES": ["rest_framework.throttling.ScopedRateThrottle"],
    # How many reverse proxies stand in front (IIS, nginx): the rate limits count
    # per client address, read from X-Forwarded-For past exactly this many. 0, the
    # default, uses the connecting address and ignores the header, which a client
    # could otherwise write to dodge the limits. Behind one proxy, set 1.
    "NUM_PROXIES": int(env("NUM_PROXIES", "0")),
    "DEFAULT_THROTTLE_RATES": {
        "login": env("THROTTLE_LOGIN", "20/min"),
        # "Forgot your password?", per calling address: each one can send an SMS.
        "password_reset": env("THROTTLE_PASSWORD_RESET", "10/hour"),
        "inbound_payments": env("THROTTLE_INBOUND_PAYMENTS", "600/min"),
        "portal": env("THROTTLE_PORTAL", "120/min"),
        "portal_login": env("THROTTLE_PORTAL_LOGIN", "10/min"),
        # The public Apply page, per calling address.
        "applications": env("THROTTLE_APPLICATIONS", "10/hour"),
    },
}

SIMPLE_JWT = {
    # Thirty minutes, not eight hours. An access token cannot be revoked — it is
    # checked by signature alone — so its lifetime IS the window in which a
    # disabled user keeps working. Short is only tolerable because the client
    # silently renews it; before POST /api/auth/refresh existed, eight hours was
    # the only thing standing between a teller and being logged out mid-receipt.
    "ACCESS_TOKEN_LIFETIME": timedelta(minutes=int(env("ACCESS_TOKEN_EXPIRE_MINUTES", "30"))),
    "REFRESH_TOKEN_LIFETIME": timedelta(days=int(env("REFRESH_TOKEN_EXPIRE_DAYS", "7"))),
    # Rotation is done by core.views.auth.refresh, which issues a new pair and
    # revokes the one presented through core.services.tokens. The simplejwt
    # settings that would do it (ROTATE_REFRESH_TOKENS / BLACKLIST_AFTER_ROTATION)
    # are only read by simplejwt's own views, which this project does not use.
    "AUTH_HEADER_TYPES": ("Bearer",),
    "USER_ID_FIELD": "id",
    "USER_ID_CLAIM": "user_id",
    "SIGNING_KEY": env("JWT_SIGNING_KEY", "") or SECRET_KEY,
}

# ---------------------------------------------------------------- cache
# The rate limits and the "forgot password" cool-down count in the cache. Django's
# default keeps a separate count in each process, so behind gunicorn's three
# workers every limit was three times looser than set. A table in the database is
# shared by every worker and needs nothing more on the server; the table is made
# by migration 0047. Redis can replace it later through CACHE_BACKEND and
# CACHE_LOCATION, without a code change.
CACHES = {
    "default": {
        "BACKEND": env("CACHE_BACKEND", "django.core.cache.backends.db.DatabaseCache"),
        "LOCATION": env("CACHE_LOCATION", "lms_cache"),
        "TIMEOUT": 3600,
        "OPTIONS": {"MAX_ENTRIES": 20000},
    }
}

# ---------------------------------------------------------------- cors
CORS_ALLOWED_ORIGINS = env_list(
    "CORS_ALLOWED_ORIGINS",
    "http://localhost:5173,http://127.0.0.1:5173",
)
CORS_ALLOW_CREDENTIALS = True
CSRF_TRUSTED_ORIGINS = CORS_ALLOWED_ORIGINS

# ---------------------------------------------------------------- i18n / static
LANGUAGE_CODE = "en-us"
TIME_ZONE = env("TIME_ZONE", "UTC")
USE_I18N = True
USE_TZ = True

STATIC_URL = "static/"
STATIC_ROOT = BASE_DIR / "staticfiles"
STATICFILES_DIRS = [FRONTEND_DIST / "assets"] if (FRONTEND_DIST / "assets").exists() else []

# Borrower KYC documents. Served by Django in development; put a web server or
# object store in front of this in production.
MEDIA_URL = "media/"
MEDIA_ROOT = Path(env("MEDIA_ROOT", str(BASE_DIR / "media")))
MAX_UPLOAD_BYTES = int(env("MAX_UPLOAD_BYTES", str(10 * 1024 * 1024)))
ALLOWED_UPLOAD_TYPES = env_list(
    "ALLOWED_UPLOAD_TYPES",
    "application/pdf,image/jpeg,image/png,image/webp,image/tiff,"
    "application/msword,"
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
)

# Account lockout after repeated bad passwords
LOGIN_MAX_ATTEMPTS = int(env("LOGIN_MAX_ATTEMPTS", "5"))
LOGIN_LOCKOUT_MINUTES = int(env("LOGIN_LOCKOUT_MINUTES", "15"))

# Links for staff to choose their own password (services/password_links.py): an
# invitation when an account is made, a reset from "Forgot your password?".
PASSWORD_INVITE_HOURS = int(env("PASSWORD_INVITE_HOURS", "72"))
PASSWORD_RESET_MINUTES = int(env("PASSWORD_RESET_MINUTES", "60"))
# The address people open the system at, for those links, e.g. https://lms.example.com.
# Blank: https:// and the first ALLOWED_HOSTS name in production.
PUBLIC_URL = env("PUBLIC_URL", "")

# ---------------------------------------------------------------- api schema
SPECTACULAR_SETTINGS = {
    "TITLE": "Loan Management System API",
    "DESCRIPTION": (
        "Borrowers, loans, repayments, savings, a double-entry general ledger, IFRS 9 "
        "provisioning, funder borrowings and period close.\n\n"
        "**Money is a decimal string**, never a JSON number — `\"1234.56\"` — so cents "
        "survive the round trip. Parse it as a decimal, not a float.\n\n"
        "**Authenticate** with `POST /api/auth/login`, then send `Authorization: Bearer "
        "<access_token>`. Access tokens last 30 minutes; exchange the refresh token at "
        "`POST /api/auth/refresh` to renew. A refresh token is good for exactly one use.\n\n"
        "**409 Conflict** means the date falls in a closed accounting period, which is "
        "distinct from a 400 validation failure and needs a different response from a "
        "client: pick another date, or ask an administrator to reopen the period."
    ),
    "VERSION": "1.0.0",
    "SERVE_INCLUDE_SCHEMA": False,
    # Enum names are generated from the choice values, which collide across models
    # (several have an `active`); naming them explicitly keeps the generated
    # clients readable instead of producing Status1, Status2, Status3.
    "ENUM_NAME_OVERRIDES": {
        "LoanStatusEnum": "core.models.LoanStatus.choices",
        "InstalmentStatusEnum": "core.models.InstalmentStatus.choices",
        "TxnTypeEnum": "core.models.TxnType.choices",
        "SavingsStatusEnum": "core.models.SavingsStatus.choices",
        "SavingsTxnTypeEnum": "core.models.SavingsTxnType.choices",
        "NotificationStatusEnum": "core.models.NotificationStatus.choices",
        "RoleEnum": "core.models.Role.choices",
        "AccountTypeEnum": "core.models.AccountType.choices",
        "PeriodStateEnum": "core.models.PeriodState.choices",
        "FacilityTxnTypeEnum": "core.models.FacilityTxnType.choices",
        "CapitalTxnTypeEnum": "core.models.CapitalTxnType.choices",
    },
    "COMPONENT_SPLIT_REQUEST": True,
    "SORT_OPERATIONS": False,
}

# ---------------------------------------------------------------- messages
# How borrower reminders, arrears notices and receipts actually leave the
# building. See core/services/gateways.py.
#
# "console" by default on purpose: a development machine running against seeded
# data must not text real-looking phone numbers. Set MESSAGE_SMS_BACKEND=http and
# fill in MESSAGE_HTTP_URL to deliver for real.
MESSAGE_SMS_BACKEND = env("MESSAGE_SMS_BACKEND", "console")
MESSAGE_EMAIL_BACKEND = env("MESSAGE_EMAIL_BACKEND", "console")
# WhatsApp: "console" (log only, the default), "meta", "twilio", or "off" to send every
# WhatsApp-preferring borrower's messages by SMS instead.
MESSAGE_WHATSAPP_BACKEND = env("MESSAGE_WHATSAPP_BACKEND", "console")
# Test mode: when set, every SMS and WhatsApp goes to this number (and every email
# to MESSAGE_TEST_EMAIL) instead of the borrower, marked with whom it was for.
# For testing against real-looking data without texting real people.
MESSAGE_TEST_RECIPIENT = env("MESSAGE_TEST_RECIPIENT", "")
MESSAGE_TEST_EMAIL = env("MESSAGE_TEST_EMAIL", "")
# Numbers are kept as people write them (0771 234 567). Providers want them in
# international form, so a number with no country code is given this one.
MESSAGE_DEFAULT_COUNTRY_CODE = env("MESSAGE_DEFAULT_COUNTRY_CODE", "263").lstrip("+")
MESSAGE_MAX_ATTEMPTS = int(env("MESSAGE_MAX_ATTEMPTS", "3"))
MESSAGE_FILE_PATH = env("MESSAGE_FILE_PATH", "")

# The generic HTTP gateway. Everything a provider needs is configuration, so
# swapping aggregator is an .env change rather than a code change.
MESSAGE_HTTP = {
    "url": env("MESSAGE_HTTP_URL", ""),
    "method": env("MESSAGE_HTTP_METHOD", "POST"),
    "format": env("MESSAGE_HTTP_FORMAT", "form"),       # form | json
    "to_field": env("MESSAGE_HTTP_TO_FIELD", "to"),
    "body_field": env("MESSAGE_HTTP_BODY_FIELD", "message"),
    "id_path": env("MESSAGE_HTTP_ID_PATH", ""),          # e.g. SMSMessageData.Recipients.0.messageId
    # How the recipient's number is sent: as_typed (0771 234 567), plus (+263771234567)
    # or plain (263771234567). Most APIs want plus or plain.
    "number_format": env("MESSAGE_HTTP_NUMBER_FORMAT", "as_typed"),
    "timeout": int(env("MESSAGE_HTTP_TIMEOUT", "20")),
    # Fixed fields and headers, as "key=value" pairs separated by "|". Kept out of
    # the URL so an API key never lands in an access log.
    "extra": _pairs(env("MESSAGE_HTTP_FIELDS", "")),
    "headers": _pairs(env("MESSAGE_HTTP_HEADERS", "")),
}

# Twilio, for MESSAGE_SMS_BACKEND=twilio and/or MESSAGE_WHATSAPP_BACKEND=twilio.
# The account SID and auth token are on the Twilio console's front page. An API
# key (SK...) and its secret may be used instead of the auth token.
TWILIO = {
    "account_sid": env("TWILIO_ACCOUNT_SID", ""),
    "auth_token": env("TWILIO_AUTH_TOKEN", ""),
    "api_key_sid": env("TWILIO_API_KEY_SID", ""),
    "api_key_secret": env("TWILIO_API_KEY_SECRET", ""),
    # SMS: a Twilio number (+1...), an approved alphanumeric sender ("ZINMAD"), or a
    # Messaging Service SID (MG...), which picks the sender per country for you.
    "sms_from": env("TWILIO_SMS_FROM", ""),
    "messaging_service_sid": env("TWILIO_MESSAGING_SERVICE_SID", ""),
    # WhatsApp: the WhatsApp-enabled number, e.g. +14155238886 for Twilio's sandbox.
    "whatsapp_from": env("TWILIO_WHATSAPP_FROM", ""),
    # Approved WhatsApp templates (Content SIDs, HX...), one per message kind:
    # "reminder=HX...|arrears=HX...|receipt=HX...|promise=HX...". A kind with no
    # template is sent as plain text, which WhatsApp only delivers within 24 hours
    # of the borrower last writing to you; otherwise it falls back to SMS.
    "whatsapp_templates": _pairs(env("TWILIO_WHATSAPP_TEMPLATES", "")),
    "timeout": int(env("TWILIO_TIMEOUT", "20")),
    # Overridable only so tests can point it somewhere harmless.
    "api_base": env("TWILIO_API_BASE", "https://api.twilio.com"),
}

# Mobile-money payouts (services/payouts.py): a provider's "send money" call,
# configured like the SMS gateway. Blank URL: payouts are logged, not sent.
PAYOUT_HTTP = {
    "url": env("PAYOUT_HTTP_URL", ""),
    "format": env("PAYOUT_HTTP_FORMAT", "json"),                 # json | form
    "to_field": env("PAYOUT_HTTP_TO_FIELD", "msisdn"),
    "amount_field": env("PAYOUT_HTTP_AMOUNT_FIELD", "amount"),
    "reference_field": env("PAYOUT_HTTP_REFERENCE_FIELD", "reference"),
    "number_format": env("PAYOUT_HTTP_NUMBER_FORMAT", "plain"),  # plain 2637... | plus +2637...
    "id_path": env("PAYOUT_HTTP_ID_PATH", ""),
    "timeout": int(env("PAYOUT_HTTP_TIMEOUT", "30")),
    "extra": _pairs(env("PAYOUT_HTTP_FIELDS", "")),
    "headers": _pairs(env("PAYOUT_HTTP_HEADERS", "")),
}

# Meta's WhatsApp Cloud API, for MESSAGE_WHATSAPP_BACKEND=meta: WhatsApp with no
# provider in between. All of it comes from Meta's WhatsApp Manager / the app's
# WhatsApp "API Setup" page.
META_WHATSAPP = {
    # A permanent system-user token (the one on the API Setup page lasts 24 hours).
    "token": env("META_WHATSAPP_TOKEN", ""),
    # The id of the business phone number (not the number itself).
    "phone_number_id": env("META_WHATSAPP_PHONE_NUMBER_ID", ""),
    # Approved template names, one per kind: "reminder=lms_reminder|arrears=lms_arrears|..."
    "templates": _pairs(env("META_WHATSAPP_TEMPLATES", "")),
    "language": env("META_WHATSAPP_LANGUAGE", "en"),
    "version": env("META_GRAPH_VERSION", "v23.0"),
    # For the delivery webhook: any string you choose (entered again in Meta's
    # webhook settings), and the app secret Meta signs each call with.
    "verify_token": env("META_WHATSAPP_VERIFY_TOKEN", ""),
    "app_secret": env("META_APP_SECRET", ""),
    "timeout": int(env("META_WHATSAPP_TIMEOUT", "20")),
    "api_base": env("META_GRAPH_API_BASE", "https://graph.facebook.com"),
}

# ---------------------------------------------------------------- credit bureau
# "none" by default: a lender without a bureau contract sees no button, not a
# pretend report. "demo" fabricates a deterministic report for rehearsals and
# tests; "http" asks a real bureau. See core/services/bureau.py.
BUREAU_BACKEND = env("BUREAU_BACKEND", "none")
BUREAU_VALID_DAYS = int(env("BUREAU_VALID_DAYS", "90"))
BUREAU_HTTP = {
    "url": env("BUREAU_HTTP_URL", ""),
    "method": env("BUREAU_HTTP_METHOD", "POST"),
    "id_field": env("BUREAU_HTTP_ID_FIELD", "national_id"),
    "timeout": int(env("BUREAU_HTTP_TIMEOUT", "20")),
    "extra": _pairs(env("BUREAU_HTTP_FIELDS", "")),
    "headers": _pairs(env("BUREAU_HTTP_HEADERS", "")),
    # Dotted paths to each figure in the bureau's JSON answer.
    "paths": {
        "score": env("BUREAU_HTTP_SCORE_PATH", "score"),
        "score_max": env("BUREAU_HTTP_SCORE_MAX_PATH", ""),
        "open_accounts": env("BUREAU_HTTP_OPEN_ACCOUNTS_PATH", "open_accounts"),
        "accounts_in_arrears": env("BUREAU_HTTP_ARREARS_PATH", "accounts_in_arrears"),
        "defaults": env("BUREAU_HTTP_DEFAULTS_PATH", "defaults"),
        "worst_days_in_arrears": env("BUREAU_HTTP_WORST_DAYS_PATH", "worst_days_in_arrears"),
        "total_exposure": env("BUREAU_HTTP_EXPOSURE_PATH", "total_exposure"),
        "reference": env("BUREAU_HTTP_REFERENCE_PATH", "reference"),
    },
}

# ---------------------------------------------------------------- incoming payments
# Mobile-money and bank notifications arrive at /api/payments/inbound/<provider>,
# signed with HMAC-SHA256 of the raw body in the header named below. Each provider
# has its own secret ("provider=secret|provider=secret"); a provider with no secret
# is refused, so nothing unsigned is ever posted. See core/services/inbound.py.
INBOUND_PAYMENT_SECRETS = _pairs(env("INBOUND_PAYMENT_SECRETS", ""))
INBOUND_PAYMENT_SIGNATURE_HEADER = env("INBOUND_PAYMENT_SIGNATURE_HEADER", "X-Signature")
# Dotted paths to each field in the provider's JSON, the same for every provider
# unless a provider's own are given as INBOUND_PAYMENT_PATHS_<PROVIDER>.
INBOUND_PAYMENT_PATHS = {
    "id": "id", "amount": "amount", "currency": "currency", "date": "date",
    "phone": "phone", "name": "name", "reference": "reference",
    **_pairs(env("INBOUND_PAYMENT_PATHS", "")),
}
INBOUND_PAYMENT_PROVIDER_PATHS = {
    key[len("INBOUND_PAYMENT_PATHS_"):].lower(): _pairs(value)
    for key, value in os.environ.items() if key.startswith("INBOUND_PAYMENT_PATHS_")
}

# Email, for the email channel when MESSAGE_EMAIL_BACKEND is "smtp".
# Who is emailed when a scheduled job fails (core/services/jobs.py), comma-separated.
# Empty: failures show in the app only.
JOB_ALERT_EMAILS = env_list("JOB_ALERT_EMAILS", "")
EMAIL_BACKEND = env("EMAIL_BACKEND", "django.core.mail.backends.smtp.EmailBackend")
EMAIL_HOST = env("EMAIL_HOST", "")
EMAIL_PORT = int(env("EMAIL_PORT", "587"))
EMAIL_HOST_USER = env("EMAIL_HOST_USER", "")
EMAIL_HOST_PASSWORD = env("EMAIL_HOST_PASSWORD", "")
EMAIL_USE_TLS = env_bool("EMAIL_USE_TLS", True)
EMAIL_TIMEOUT = int(env("EMAIL_TIMEOUT", "20"))
DEFAULT_FROM_EMAIL = env("DEFAULT_FROM_EMAIL", "no-reply@example.com")

# ---------------------------------------------------------------- production
# These only bite when DEBUG is off, so development is unaffected. Behind a
# reverse proxy that terminates TLS, the proxy must set X-Forwarded-Proto.
if not DEBUG:
    SECURE_SSL_REDIRECT = env_bool("SECURE_SSL_REDIRECT", True)
    SECURE_PROXY_SSL_HEADER = ("HTTP_X_FORWARDED_PROTO", "https")
    SESSION_COOKIE_SECURE = True
    CSRF_COOKIE_SECURE = True
    SECURE_HSTS_SECONDS = int(env("SECURE_HSTS_SECONDS", str(60 * 60 * 24 * 365)))
    SECURE_HSTS_INCLUDE_SUBDOMAINS = True
    SECURE_HSTS_PRELOAD = True
    SECURE_CONTENT_TYPE_NOSNIFF = True
    SECURE_REFERRER_POLICY = "same-origin"
    X_FRAME_OPTIONS = "DENY"

    if SECRET_KEY.startswith("django-insecure") or len(SECRET_KEY) < 32:
        raise ImproperlyConfigured(
            "SECRET_KEY is the development placeholder. Set a long random value in "
            "backend/.env before running with DEBUG off. Generate one with:\n"
            '  python -c "import secrets; print(secrets.token_urlsafe(64))"')

LOGGING = {
    "version": 1,
    "disable_existing_loggers": False,
    "handlers": {"console": {"class": "logging.StreamHandler"}},
    "root": {"handlers": ["console"], "level": env("LOG_LEVEL", "INFO")},
    "loggers": {
        "django.db.backends": {"level": env("SQL_LOG_LEVEL", "WARNING"), "handlers": ["console"],
                               "propagate": False},
    },
}

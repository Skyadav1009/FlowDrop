import os
from pathlib import Path

import dj_database_url
from dotenv import load_dotenv

BASE_DIR = Path(__file__).resolve().parents[2]
load_dotenv(BASE_DIR / ".env")


def values(name, default=""):
    return [value.strip() for value in os.getenv(name, default).split(",") if value.strip()]


DEBUG = False
ROOT_URLCONF = "config.urls"
ASGI_APPLICATION = "config.asgi.application"
WSGI_APPLICATION = "config.wsgi.application"
AUTH_USER_MODEL = "accounts.User"
DEFAULT_AUTO_FIELD = "django.db.models.BigAutoField"
USE_TZ = True
LANGUAGE_CODE = "en-us"
TIME_ZONE = "UTC"

INSTALLED_APPS = [
    "daphne", "django.contrib.admin", "django.contrib.auth",
    "django.contrib.contenttypes", "django.contrib.sessions",
    "django.contrib.messages", "django.contrib.staticfiles",
    "rest_framework", "rest_framework_simplejwt.token_blacklist",
    "corsheaders", "drf_spectacular", "accounts", "transfers",
]
MIDDLEWARE = [
    "django.middleware.security.SecurityMiddleware",
    "whitenoise.middleware.WhiteNoiseMiddleware",
    "corsheaders.middleware.CorsMiddleware",
    "django.contrib.sessions.middleware.SessionMiddleware",
    "django.middleware.common.CommonMiddleware",
    "django.middleware.csrf.CsrfViewMiddleware",
    "django.contrib.auth.middleware.AuthenticationMiddleware",
    "django.contrib.messages.middleware.MessageMiddleware",
    "django.middleware.clickjacking.XFrameOptionsMiddleware",
]
TEMPLATES = [{
    "BACKEND": "django.template.backends.django.DjangoTemplates",
    "APP_DIRS": True,
    "OPTIONS": {"context_processors": [
        "django.template.context_processors.request",
        "django.contrib.auth.context_processors.auth",
        "django.contrib.messages.context_processors.messages",
    ]},
}]
AUTH_PASSWORD_VALIDATORS = [
    {"NAME": f"django.contrib.auth.password_validation.{validator}"}
    for validator in (
        "UserAttributeSimilarityValidator", "MinimumLengthValidator",
        "CommonPasswordValidator", "NumericPasswordValidator",
    )
]
STATIC_URL = "/static/"
STATIC_ROOT = BASE_DIR / "staticfiles"
STORAGES = {
    "default": {"BACKEND": "django.core.files.storage.FileSystemStorage"},
    "staticfiles": {"BACKEND": "whitenoise.storage.CompressedManifestStaticFilesStorage"},
}
DATA_UPLOAD_MAX_MEMORY_SIZE = 384 * 1024
FILE_UPLOAD_MAX_MEMORY_SIZE = 0
# FlowDrop has only a small JSON API. Disallow uploaded files outright.
DATA_UPLOAD_MAX_NUMBER_FILES = 0
SECURE_REFERRER_POLICY = "no-referrer"
X_FRAME_OPTIONS = "DENY"
LOGGING = {
    "version": 1,
    "disable_existing_loggers": False,
    "formatters": {"event_json": {"format": "%(message)s"}},
    "handlers": {
        "flowdrop_audit": {"class": "logging.StreamHandler", "formatter": "event_json"},
    },
    "loggers": {
        "flowdrop.audit": {"handlers": ["flowdrop_audit"], "level": "INFO", "propagate": False},
    },
}

REST_FRAMEWORK = {
    "DEFAULT_AUTHENTICATION_CLASSES": (
        "rest_framework_simplejwt.authentication.JWTAuthentication",
    ),
    "DEFAULT_PERMISSION_CLASSES": ("rest_framework.permissions.IsAuthenticated",),
    "DEFAULT_PARSER_CLASSES": ("rest_framework.parsers.JSONParser",),
    "DEFAULT_RENDERER_CLASSES": ("rest_framework.renderers.JSONRenderer",),
    "DEFAULT_SCHEMA_CLASS": "drf_spectacular.openapi.AutoSchema",
    "DEFAULT_THROTTLE_CLASSES": ("rest_framework.throttling.ScopedRateThrottle",),
    "DEFAULT_THROTTLE_RATES": {
        "auth": "15/minute", "rooms": "20/minute", "pair": "12/minute",
        "control": "180/minute", "ice": "24/minute",
    },
    "DEFAULT_PAGINATION_CLASS": "rest_framework.pagination.PageNumberPagination",
    "PAGE_SIZE": 20,
    "NUM_PROXIES": int(os.getenv("TRUSTED_PROXY_COUNT", "0")),
}
SIMPLE_JWT = {
    "ROTATE_REFRESH_TOKENS": True,
    "BLACKLIST_AFTER_ROTATION": True,
}
SPECTACULAR_SETTINGS = {"TITLE": "FlowDrop API", "VERSION": "1.0.0"}
CORS_ALLOWED_ORIGINS = values("FRONTEND_ORIGINS", "http://localhost:5173,http://127.0.0.1:5173")
CSRF_TRUSTED_ORIGINS = CORS_ALLOWED_ORIGINS
SIGNAL_ORIGINS = CORS_ALLOWED_ORIGINS
CORS_ALLOW_HEADERS = (
    "accept", "authorization", "content-type", "x-csrftoken", "x-room-token",
)

REDIS_URL = os.getenv("REDIS_URL")
CHANNEL_LAYERS = {
    "default": {
        "BACKEND": "channels_redis.core.RedisChannelLayer",
        "CONFIG": {"hosts": [REDIS_URL]},
    } if REDIS_URL else {"BACKEND": "channels.layers.InMemoryChannelLayer"},
}
if REDIS_URL:
    CACHES = {"default": {"BACKEND": "django.core.cache.backends.redis.RedisCache",
                         "LOCATION": REDIS_URL}}

INVITE_MINUTES = int(os.getenv("INVITE_MINUTES", "15"))
ROOM_HOURS = int(os.getenv("ROOM_HOURS", "72"))
STUN_URLS = values("STUN_URLS")
TURN_URLS = values("TURN_URLS")
TURN_SHARED_SECRET = os.getenv("TURN_SHARED_SECRET", "")
TURN_ENABLED = os.getenv("TURN_ENABLED") == "1"
TURN_CREDENTIAL_SECONDS = int(os.getenv("TURN_CREDENTIAL_SECONDS", "3600"))
XIRSYS_IDENT = os.getenv("XIRSYS_IDENT", "").strip()
XIRSYS_SECRET = os.getenv("XIRSYS_SECRET", "").strip()
XIRSYS_CHANNEL = os.getenv("XIRSYS_CHANNEL", "flowdrop").strip()

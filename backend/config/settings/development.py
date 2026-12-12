import secrets

from .base import *  # noqa: F403

DEBUG = True
# Local only. Supply a fixed secret in .env to keep account cookies across restarts.
SECRET_KEY = os.getenv("DJANGO_SECRET_KEY") or secrets.token_urlsafe(48)
ALLOWED_HOSTS = values("DJANGO_ALLOWED_HOSTS", "localhost,127.0.0.1,[::1]")
DATABASES = {"default": dj_database_url.config(default=f"sqlite:///{BASE_DIR / 'db.sqlite3'}")}
if DATABASES["default"]["ENGINE"].endswith("sqlite3"):
    DATABASES["default"]["OPTIONS"] = {"transaction_mode": "IMMEDIATE"}

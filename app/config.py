"""Configuration centralisée, lue depuis les variables d'environnement (.env)."""
import os
from pathlib import Path

from dotenv import load_dotenv

BASE_DIR = Path(__file__).resolve().parent.parent
load_dotenv(BASE_DIR / ".env")

# --- Gradium ---
GRADIUM_API_KEY = os.getenv("GRADIUM_API_KEY", "").strip()
GRADIUM_BASE_URL = os.getenv("GRADIUM_BASE_URL", "https://eu.api.gradium.ai/api").rstrip("/")

# --- Mistral (Voxtral TTS) ---
MISTRAL_API_KEY = os.getenv("MISTRAL_API_KEY", "").strip()
MISTRAL_BASE_URL = os.getenv("MISTRAL_BASE_URL", "https://api.mistral.ai/v1").rstrip("/")

# --- Authentification ---
# AUTH_DISABLED=true désactive le login (pratique en local pour la démo).
AUTH_DISABLED = os.getenv("AUTH_DISABLED", "false").strip().lower() in ("1", "true", "yes", "on")
SESSION_SECRET = os.getenv("SESSION_SECRET", "dev-only-secret-change-me")
SESSION_COOKIE = "voice_studio_session"


def get_users() -> dict[str, str]:
    """Parse APP_USERS. Formats acceptés :
    - ``login:password,login2:password2``
    - ``login = password, login2 = password2``
    """
    raw = os.getenv("APP_USERS", "")
    users: dict[str, str] = {}
    for part in raw.split(","):
        part = part.strip()
        if not part:
            continue
        if ":" in part:
            login, password = part.split(":", 1)
        elif "=" in part:
            login, password = part.split("=", 1)
        else:
            continue
        login, password = login.strip(), password.strip()
        if login:
            users[login] = password
    return users

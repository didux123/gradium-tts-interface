"""Authentification simple par session (cookie signé via Starlette)."""
import hmac

from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel

from . import config

router = APIRouter(prefix="/api", tags=["auth"])


class LoginRequest(BaseModel):
    username: str
    password: str


def current_user(request: Request) -> str:
    """Dépendance FastAPI : retourne l'utilisateur courant ou lève 401."""
    if config.AUTH_DISABLED:
        return "local"
    user = request.session.get("user")
    if not user:
        raise HTTPException(status_code=401, detail="Authentification requise")
    return user


@router.post("/login")
def login(payload: LoginRequest, request: Request):
    if config.AUTH_DISABLED:
        request.session["user"] = "local"
        return {"ok": True, "user": "local"}
    users = config.get_users()
    expected = users.get(payload.username)
    if expected is None or not hmac.compare_digest(expected, payload.password):
        raise HTTPException(
            status_code=401, detail="Identifiant ou mot de passe incorrect"
        )
    request.session["user"] = payload.username
    return {"ok": True, "user": payload.username}


@router.post("/logout")
def logout(request: Request):
    request.session.clear()
    return {"ok": True}


@router.get("/me")
def me(request: Request):
    authenticated = config.AUTH_DISABLED or bool(request.session.get("user"))
    return {
        "auth_required": not config.AUTH_DISABLED,
        "authenticated": authenticated,
        "user": "local" if config.AUTH_DISABLED else request.session.get("user"),
    }

"""Voice Studio — backend FastAPI (Gradium + Mistral / Voxtral TTS).

Sert l'API JSON + audio et le front statique (dossier static/).
Lancement : uvicorn app.main:app --host 0.0.0.0 --port 8000
"""
from pathlib import Path

from fastapi import Depends, FastAPI, File, Form, HTTPException, Request, UploadFile
from fastapi.responses import Response
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field
from starlette.middleware.sessions import SessionMiddleware

from . import auth, config, gradium, mistral

BASE_DIR = Path(__file__).resolve().parent.parent
STATIC_DIR = BASE_DIR / "static"

app = FastAPI(title="Voice Studio", docs_url=None, redoc_url=None)
app.add_middleware(
    SessionMiddleware,
    secret_key=config.SESSION_SECRET,
    session_cookie=config.SESSION_COOKIE,
    same_site="lax",
    https_only=False,
)
app.include_router(auth.router)


# ---------- Schémas de requête ----------

class GradiumTTSRequest(BaseModel):
    text: str = Field(min_length=1, max_length=20000)
    voice_id: str = Field(min_length=1)
    model_name: str = "default"
    output_format: str = "wav"
    padding_bonus: float = 0.0
    temp: float = 0.7
    cfg_coef: float = 2.0


class MistralTTSRequest(BaseModel):
    text: str = Field(min_length=1, max_length=20000)
    voice_id: str = Field(min_length=1)
    model: str = "voxtral-mini-tts-3-1"
    response_format: str = "mp3"
    expressiveness: float | None = Field(default=None, ge=1.0, le=4.0)
    language: str | None = Field(default=None, max_length=12)


# ---------- Routes générales ----------

@app.get("/api/health")
def health():
    return {"status": "ok"}


@app.get("/api/config")
async def get_config(user: str = Depends(auth.current_user)):
    mistral_models = (
        await mistral.list_tts_models() if config.MISTRAL_API_KEY else mistral.MODELS
    )
    return {
        "auth_required": not config.AUTH_DISABLED,
        "user": user,
        "providers": {
            "gradium": {
                "configured": bool(config.GRADIUM_API_KEY),
                "models": gradium.MODELS,
                "formats": gradium.FORMATS,
            },
            "mistral": {
                "configured": bool(config.MISTRAL_API_KEY),
                "models": mistral_models,
                "formats": mistral.FORMATS,
            },
        },
    }


# ---------- Gradium ----------

@app.get("/api/gradium/voices")
async def gradium_voices(user: str = Depends(auth.current_user)):
    if not config.GRADIUM_API_KEY:
        raise HTTPException(status_code=503, detail="GRADIUM_API_KEY manquante dans .env")
    try:
        return {"voices": await gradium.list_voices()}
    except gradium.GradiumError as e:
        raise HTTPException(status_code=502, detail=str(e))


@app.get("/api/gradium/credits")
async def gradium_credits(user: str = Depends(auth.current_user)):
    if not config.GRADIUM_API_KEY:
        raise HTTPException(status_code=503, detail="GRADIUM_API_KEY manquante dans .env")
    try:
        return await gradium.get_credits()
    except gradium.GradiumError as e:
        raise HTTPException(status_code=502, detail=str(e))


@app.post("/api/gradium/tts")
async def gradium_tts(payload: GradiumTTSRequest, user: str = Depends(auth.current_user)):
    if not config.GRADIUM_API_KEY:
        raise HTTPException(status_code=503, detail="GRADIUM_API_KEY manquante dans .env")
    try:
        audio = await gradium.tts(
            text=payload.text,
            voice_id=payload.voice_id,
            model_name=payload.model_name,
            output_format=payload.output_format,
            padding_bonus=payload.padding_bonus,
            temp=payload.temp,
            cfg_coef=payload.cfg_coef,
        )
    except gradium.GradiumError as e:
        raise HTTPException(status_code=502, detail=str(e))
    media = gradium.MEDIA_TYPES.get(payload.output_format, "application/octet-stream")
    return Response(
        content=audio,
        media_type=media,
        headers={"X-Audio-Format": payload.output_format},
    )


# ---------- Mistral (Voxtral) ----------

@app.get("/api/mistral/voices")
async def mistral_voices(user: str = Depends(auth.current_user)):
    if not config.MISTRAL_API_KEY:
        raise HTTPException(
            status_code=503,
            detail="MISTRAL_API_KEY manquante — ajoute ta clé API Mistral dans .env",
        )
    try:
        return {"voices": await mistral.list_voices()}
    except mistral.MistralError as e:
        raise HTTPException(status_code=502, detail=str(e))


@app.post("/api/mistral/tts")
async def mistral_tts(payload: MistralTTSRequest, user: str = Depends(auth.current_user)):
    if not config.MISTRAL_API_KEY:
        raise HTTPException(
            status_code=503,
            detail="MISTRAL_API_KEY manquante — ajoute ta clé API Mistral dans .env",
        )
    try:
        audio = await mistral.tts(
            text=payload.text,
            voice_id=payload.voice_id,
            model=payload.model,
            response_format=payload.response_format,
            expressiveness=payload.expressiveness,
            language=payload.language,
        )
    except mistral.MistralError as e:
        raise HTTPException(status_code=502, detail=str(e))
    media = mistral.MEDIA_TYPES.get(payload.response_format, "application/octet-stream")
    return Response(
        content=audio,
        media_type=media,
        headers={"X-Audio-Format": payload.response_format},
    )


# ---------- Création / suppression de voix ----------

MAX_UPLOAD_BYTES = 50 * 1024 * 1024  # 50 Mo
ALLOWED_AUDIO_EXT = {"wav", "mp3", "ogg", "opus", "flac", "m4a", "aac", "webm"}


async def _read_audio_upload(audio: UploadFile) -> tuple[bytes, str]:
    """Valide et lit le fichier audio uploadé (champ multipart ``audio_file``)."""
    filename = audio.filename or "audio.wav"
    ext = filename.rsplit(".", 1)[-1].lower() if "." in filename else "wav"
    if ext not in ALLOWED_AUDIO_EXT:
        raise HTTPException(
            status_code=422,
            detail=f"Format .{ext} non supporté. Formats acceptés : {', '.join(sorted(ALLOWED_AUDIO_EXT))}",
        )
    content = await audio.read()
    if not content:
        raise HTTPException(status_code=422, detail="Fichier audio vide")
    if len(content) > MAX_UPLOAD_BYTES:
        raise HTTPException(status_code=413, detail="Fichier trop volumineux (max 50 Mo)")
    return content, filename


@app.post("/api/gradium/voices")
async def gradium_create_voice(
    audio_file: UploadFile = File(...),
    name: str = Form(...),
    language: str = Form(...),
    description: str = Form(""),
    start_s: float = Form(0.0),
    user: str = Depends(auth.current_user),
):
    if not config.GRADIUM_API_KEY:
        raise HTTPException(status_code=503, detail="GRADIUM_API_KEY manquante dans .env")
    if not name.strip():
        raise HTTPException(status_code=422, detail="Le nom de la voix est requis")
    if not language.strip():
        raise HTTPException(status_code=422, detail="La langue de l'échantillon est requise (ex. fr, en)")
    content, filename = await _read_audio_upload(audio_file)
    try:
        voice = await gradium.create_voice(
            content, filename, name.strip(), language.strip(), description.strip(), start_s
        )
    except gradium.GradiumError as e:
        raise HTTPException(status_code=502, detail=str(e))
    return {"voice": voice}


@app.delete("/api/gradium/voices/{voice_id}")
async def gradium_delete_voice(voice_id: str, user: str = Depends(auth.current_user)):
    try:
        await gradium.delete_voice(voice_id)
    except gradium.GradiumError as e:
        raise HTTPException(status_code=502, detail=str(e))
    return {"ok": True}


@app.post("/api/mistral/voices")
async def mistral_create_voice(
    audio_file: UploadFile = File(...),
    name: str = Form(...),
    description: str = Form(""),
    languages: str = Form(""),  # séparées par des virgules, ex "fr, en"
    gender: str = Form(""),
    user: str = Depends(auth.current_user),
):
    if not config.MISTRAL_API_KEY:
        raise HTTPException(
            status_code=503,
            detail="MISTRAL_API_KEY manquante — ajoute ta clé API Mistral dans .env",
        )
    if not name.strip():
        raise HTTPException(status_code=422, detail="Le nom de la voix est requis")
    content, filename = await _read_audio_upload(audio_file)
    langs = [x.strip() for x in languages.split(",") if x.strip()]
    try:
        voice = await mistral.create_voice(
            content, filename, name.strip(), description.strip(), langs, gender.strip()
        )
    except mistral.MistralError as e:
        raise HTTPException(status_code=502, detail=str(e))
    return {"voice": voice}


@app.delete("/api/mistral/voices/{voice_id}")
async def mistral_delete_voice(voice_id: str, user: str = Depends(auth.current_user)):
    try:
        await mistral.delete_voice(voice_id)
    except mistral.MistralError as e:
        raise HTTPException(status_code=502, detail=str(e))
    return {"ok": True}


# ---------- Front statique (en dernier pour laisser passer /api/*) ----------

app.mount("/", StaticFiles(directory=str(STATIC_DIR), html=True), name="static")

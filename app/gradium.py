"""Client REST minimal pour l'API Gradium (https://docs.gradium.ai)."""
import httpx

from . import config

MODELS = [
    {
        "id": "default",
        "label": "Default",
        "description": "Modèle TTS par défaut de Gradium (recommandé).",
    },
]

FORMATS = ["wav", "opus", "pcm", "pcm_16000", "pcm_24000", "ulaw_8000", "alaw_8000"]

MEDIA_TYPES = {
    "wav": "audio/wav",
    "opus": "audio/ogg",
    "pcm": "application/octet-stream",
    "pcm_16000": "application/octet-stream",
    "pcm_24000": "application/octet-stream",
    "ulaw_8000": "application/octet-stream",
    "alaw_8000": "application/octet-stream",
}


class GradiumError(Exception):
    """Erreur remontée par l'API Gradium."""


def _headers() -> dict:
    return {"x-api-key": config.GRADIUM_API_KEY}


async def list_voices(include_catalog: bool = True) -> list[dict]:
    """Liste les voix (custom + catalogue) et les normalise pour le front."""
    params = {"limit": 0, "include_catalog": int(include_catalog)}
    async with httpx.AsyncClient(timeout=30) as client:
        r = await client.get(
            f"{config.GRADIUM_BASE_URL}/voices/", headers=_headers(), params=params
        )
    if r.status_code >= 400:
        raise GradiumError(f"Gradium voices : HTTP {r.status_code} — {r.text[:300]}")
    data = r.json()
    if isinstance(data, list):
        items = data
    else:
        items = data.get("voices") or data.get("items") or []

    voices = []
    for v in items:
        tags = v.get("tags") or []
        region = next(
            (
                t.get("value")
                for t in tags
                if isinstance(t, dict) and t.get("category") == "region"
            ),
            None,
        )
        voices.append(
            {
                "id": v.get("uid") or v.get("voice_id") or "",
                "name": v.get("name") or "Sans nom",
                "description": v.get("description") or "",
                "language": v.get("language") or v.get("locale") or "",
                "country": region or v.get("country") or "",
                "gender": v.get("gender") or "",
                "is_custom": not bool(v.get("is_catalog")),
                "is_pro_clone": bool(v.get("is_pro_clone")),
            }
        )
    return [v for v in voices if v["id"]]


async def get_credits() -> dict:
    """Crédits restants / alloués du compte Gradium."""
    async with httpx.AsyncClient(timeout=30) as client:
        r = await client.get(f"{config.GRADIUM_BASE_URL}/usages/credits", headers=_headers())
    if r.status_code >= 400:
        raise GradiumError(f"Gradium credits : HTTP {r.status_code} — {r.text[:300]}")
    return r.json()


async def create_voice(
    audio_bytes: bytes,
    filename: str,
    name: str,
    language: str,
    description: str = "",
    start_s: float = 0.0,
) -> dict:
    """Crée une voix custom par clonage d'un fichier audio.

    Envoie ``POST {base}/voices/`` en multipart/form-data avec les champs
    ``audio_file``, ``name``, ``language`` (requis par l'API), ``description``,
    ``start_s``, ``input_format``.
    """
    ext = filename.rsplit(".", 1)[-1].lower() if "." in filename else "wav"
    data = {
        "name": name,
        "language": language,
        "start_s": str(start_s),
        "input_format": ext,
    }
    if description:
        data["description"] = description
    files = {"audio_file": (filename, audio_bytes, f"audio/{ext}")}
    async with httpx.AsyncClient(timeout=300) as client:
        r = await client.post(
            f"{config.GRADIUM_BASE_URL}/voices/",
            headers=_headers(),
            data=data,
            files=files,
        )
    if r.status_code >= 400:
        raise GradiumError(f"Gradium création voix : HTTP {r.status_code} — {r.text[:400]}")
    return r.json()


async def delete_voice(voice_uid: str) -> None:
    """Supprime une voix custom (``DELETE {base}/voices/{uid}``)."""
    async with httpx.AsyncClient(timeout=30) as client:
        r = await client.delete(
            f"{config.GRADIUM_BASE_URL}/voices/{voice_uid}", headers=_headers()
        )
    if r.status_code >= 400:
        raise GradiumError(f"Gradium suppression voix : HTTP {r.status_code} — {r.text[:300]}")


async def tts(
    text: str,
    voice_id: str,
    model_name: str = "default",
    output_format: str = "wav",
    padding_bonus: float = 0.0,
    temp: float = 0.7,
    cfg_coef: float = 2.0,
) -> bytes:
    """Synthèse TTS buffered, retourne les bytes audio."""
    payload = {
        "text": text,
        "voice_id": voice_id,
        "output_format": output_format,
        "only_audio": True,
        "model_name": model_name,
        "json_config": {
            "padding_bonus": padding_bonus,
            "temp": temp,
            "cfg_coef": cfg_coef,
        },
    }
    async with httpx.AsyncClient(timeout=180) as client:
        r = await client.post(
            f"{config.GRADIUM_BASE_URL}/speech/tts",
            headers={**_headers(), "Content-Type": "application/json"},
            json=payload,
        )
    if r.status_code >= 400:
        raise GradiumError(f"Gradium TTS : HTTP {r.status_code} — {r.text[:500]}")
    return r.content

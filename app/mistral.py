"""Client REST minimal pour l'API Mistral Audio — Voxtral TTS
(https://docs.mistral.ai/studio/audio/text-to-speech).
"""
import base64

import httpx

from . import config

# Liste de secours si l'API /models est injoignable
FALLBACK_MODELS = [
    {
        "id": "voxtral-mini-tts-3-1",
        "label": "Voxtral Mini TTS 3.1",
        "badge": "Dernier modèle",
        "description": "Modèle de voix Mistral le plus récent : 39 langues, expressivité, realtime.",
    },
    {
        "id": "voxtral-mini-tts-3-0",
        "label": "Voxtral Mini TTS 3.0",
        "description": "Génération naturelle et expressive, émotion et rythme contrôlables, 35+ langues.",
    },
    {
        "id": "voxtral-mini-tts-2603",
        "label": "Voxtral Mini TTS",
        "badge": "Déprécié",
        "description": "Première version TTS (mars 2026), dépréciée — remplacée par voxtral-mini-tts-3.",
    },
]

# Compat : ancienne constante statique
MODELS = FALLBACK_MODELS

FORMATS = ["mp3", "wav", "opus", "flac", "pcm"]

MEDIA_TYPES = {
    "mp3": "audio/mpeg",
    "wav": "audio/wav",
    "opus": "audio/ogg",
    "flac": "audio/flac",
    "pcm": "application/octet-stream",
}

# Codes de locale renvoyés par l'API -> libellé français
_LOCALE_LABELS = {
    "ar": "Arabe", "ca": "Catalan", "cs": "Tchèque", "da": "Danois",
    "de": "Allemand", "el": "Grec", "en": "Anglais", "en_us": "Anglais (US)",
    "en_gb": "Anglais (UK)", "es": "Espagnol", "fi": "Finnois", "fr": "Français",
    "fr_fr": "Français", "hi": "Hindi", "hu": "Hongrois", "it": "Italien",
    "ja": "Japonais", "ko": "Coréen", "nl": "Néerlandais", "no": "Norvégien",
    "pl": "Polonais", "pt": "Portugais", "pt_br": "Portugais (BR)",
    "ro": "Roumain", "ru": "Russe", "sv": "Suédois", "tr": "Turc",
    "uk": "Ukrainien", "vi": "Vietnamien", "zh": "Chinois",
}


class MistralError(Exception):
    """Erreur remontée par l'API Mistral."""


def _headers() -> dict:
    return {"Authorization": f"Bearer {config.MISTRAL_API_KEY}"}


def _label_locale(code: str) -> str:
    return _LOCALE_LABELS.get(code.lower(), code)


async def list_tts_models() -> list[dict]:
    """Modèles de génération audio (TTS) disponibles sur le compte Mistral.

    Interroge ``GET /v1/models`` et garde ceux avec la capability
    ``audio_speech``. Les alias (``-latest``, ``-3``…) sont dédoublonnés en
    gardant l'id canonique (`billing_model_name`). Tri du plus récent au plus
    ancien ; repli sur une liste statique si l'API est injoignable.
    """
    try:
        async with httpx.AsyncClient(timeout=15) as client:
            r = await client.get(f"{config.MISTRAL_BASE_URL}/models", headers=_headers())
        if r.status_code >= 400:
            raise MistralError(f"Mistral models : HTTP {r.status_code} — {r.text[:200]}")
        data = r.json()
        entries = [
            m for m in (data.get("data") or [])
            if isinstance(m, dict) and m.get("capabilities", {}).get("audio_speech")
        ]
        if not entries:
            return FALLBACK_MODELS

        # Dédoublonne les alias : une entrée par modèle canonique
        canonical: dict[str, dict] = {}
        for m in entries:
            key = m.get("billing_model_name") or m.get("id") or ""
            if not key:
                continue
            if key not in canonical or m.get("id") == key:
                canonical[key] = m

        models = []
        for m in canonical.values():
            mid = m.get("id") or ""
            desc = m.get("description") or ""
            badge = None
            dep = m.get("deprecation")
            if dep:
                badge = "Déprécié"
                date = str(dep)[:10]
                repl = m.get("deprecation_replacement_model")
                desc = f"{desc} ⚠️ Déprécié le {date}" + (
                    f" — remplacé par `{repl}`." if repl else "."
                )
            caps = m.get("audio_speech_capabilities") or {}
            extras = []
            if caps.get("expressiveness"):
                extras.append("expressivité")
            if caps.get("phoneme_hints"):
                extras.append("phonèmes")
            if "realtime" in (caps.get("modes") or []):
                extras.append("realtime")
            langs = caps.get("languages") or []
            if langs:
                extras.append(f"{len(langs)} langues")
            if extras:
                desc = f"{desc} ({', '.join(extras)})" if desc else f"({', '.join(extras)})"
            models.append({
                "id": mid,
                "label": m.get("name") or mid,
                "badge": badge,
                "description": desc,
                # released_at None = preview la plus récente → triée en premier
                "_released": m.get("released_at") or "9999-12-31",
            })

        models.sort(key=lambda x: x["_released"], reverse=True)
        for i, m in enumerate(models):
            m.pop("_released", None)
            if i == 0 and not m["badge"]:
                m["badge"] = "Dernier modèle"
        return models
    except Exception:
        return FALLBACK_MODELS


async def list_voices() -> list[dict]:
    """Liste toutes les voix Mistral (preset + custom).

    L'API pagine par ``offset`` (page_size plafonné à 10 côté serveur).
    """
    voices: dict[str, dict] = {}
    offset = 0
    total = None
    async with httpx.AsyncClient(timeout=30) as client:
        for _ in range(50):  # sécurité : 500 voix max
            r = await client.get(
                f"{config.MISTRAL_BASE_URL}/audio/voices",
                headers=_headers(),
                params={"type": "all", "page_size": 10, "offset": offset},
            )
            if r.status_code >= 400:
                raise MistralError(
                    f"Mistral voices : HTTP {r.status_code} — {r.text[:300]}"
                )
            data = r.json()
            items = data.get("items") if isinstance(data, dict) else data
            if not items:
                break
            if isinstance(data, dict):
                total = data.get("total")
            for v in items:
                vid = v.get("id") or v.get("voice_id") or ""
                if not vid or vid in voices:
                    continue
                langs = v.get("languages") or []
                if isinstance(langs, str):
                    langs = [langs]
                vtype = v.get("type") or "preset"
                voices[vid] = {
                    "id": vid,
                    "name": v.get("name") or v.get("slug") or vid,
                    "slug": v.get("slug") or "",
                    "description": v.get("description") or "",
                    "language": ", ".join(_label_locale(str(x)) for x in langs),
                    "country": "",
                    "gender": v.get("gender") or "",
                    "is_custom": vtype != "preset",
                    "is_pro_clone": False,
                }
            offset += len(items)
            if total is not None and offset >= int(total):
                break
            if len(items) < 10:
                break
    return list(voices.values())


async def create_voice(
    audio_bytes: bytes,
    filename: str,
    name: str,
    description: str = "",
    languages: list[str] | None = None,
    gender: str = "",
) -> dict:
    """Crée une voix custom par clonage d'un fichier audio.

    Envoie ``POST {base}/audio/voices`` en JSON avec ``name``,
    ``sample_audio`` (base64 du fichier), ``sample_filename``,
    ``languages``, ``gender``, ``description``.
    """
    payload = {
        "name": name,
        "sample_audio": base64.b64encode(audio_bytes).decode("ascii"),
        "sample_filename": filename,
    }
    if description:
        payload["description"] = description
    if languages:
        payload["languages"] = languages
    if gender:
        payload["gender"] = gender
    async with httpx.AsyncClient(timeout=300) as client:
        r = await client.post(
            f"{config.MISTRAL_BASE_URL}/audio/voices",
            headers={**_headers(), "Content-Type": "application/json"},
            json=payload,
        )
    if r.status_code >= 400:
        raise MistralError(f"Mistral création voix : HTTP {r.status_code} — {r.text[:400]}")
    return r.json()


async def delete_voice(voice_id: str) -> None:
    """Supprime une voix custom (``DELETE {base}/audio/voices/{id}``)."""
    async with httpx.AsyncClient(timeout=30) as client:
        r = await client.delete(
            f"{config.MISTRAL_BASE_URL}/audio/voices/{voice_id}", headers=_headers()
        )
    if r.status_code >= 400:
        raise MistralError(f"Mistral suppression voix : HTTP {r.status_code} — {r.text[:300]}")


async def tts(
    text: str,
    voice_id: str,
    model: str = "voxtral-mini-tts-3-1",
    response_format: str = "mp3",
    expressiveness: float | None = None,
    language: str | None = None,
) -> bytes:
    """Synthèse TTS, retourne les bytes audio (décodés si base64).

    ``expressiveness`` (1.0–4.0) et ``language`` (forçage de langue, ex. "fr")
    sont des paramètres optionnels de la requête — omis s'ils ne sont pas fournis.
    """
    payload = {
        "model": model,
        "input": text,
        "voice_id": voice_id,
        "response_format": response_format,
    }
    if expressiveness is not None:
        payload["expressiveness"] = expressiveness
    if language:
        payload["language"] = language
    async with httpx.AsyncClient(timeout=180) as client:
        r = await client.post(
            f"{config.MISTRAL_BASE_URL}/audio/speech",
            headers={**_headers(), "Content-Type": "application/json"},
            json=payload,
        )
    if r.status_code >= 400:
        msg = r.text[:400]
        hint = ""
        if "tokenizer" in msg or "not supported" in msg:
            hint = (
                " — cette voix n'est pas compatible avec ce modèle ; "
                "choisis un modèle plus récent (ex. voxtral-mini-tts-3-1)."
            )
        raise MistralError(f"Mistral TTS : HTTP {r.status_code} — {msg}{hint}")
    ctype = r.headers.get("content-type", "")
    if "json" in ctype:
        data = r.json()
        b64 = data.get("audio_data") or data.get("audio") or ""
        if not b64:
            raise MistralError("Réponse Mistral sans champ audio_data")
        return base64.b64decode(b64)
    return r.content

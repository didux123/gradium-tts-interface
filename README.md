# Voice Studio — Gradium & Mistral TTS

Interface web moderne pour générer de la voix par IA avec deux fournisseurs :

- **Gradium** (https://gradium.ai) — voix custom + catalogue, crédits, paramètres avancés (vitesse, température, similarité voix), formats WAV/Opus/PCM/µ-law/A-law.
- **Mistral — Voxtral Mini TTS 3.1** (https://docs.mistral.ai/studio/audio/text-to-speech) — le dernier modèle de voix Mistral (déc. 2026) : 39 langues, 43 voix preset, clonage de voix, balises de style dans le texte. Formats MP3/WAV/Opus/FLAC/PCM.

## Fonctionnalités

- **Choix du provider** (onglets Gradium / Mistral), du **modèle** et de la **voix** (recherche + filtre « mes voix custom »)
- **Génération TTS** avec player intégré et **téléchargement** des fichiers
- **Création de voix (clonage)** chez Gradium et Mistral via une modale dédiée : upload audio (drag & drop, détection de durée), instructions exactes des champs envoyés à chaque API, aperçu live de la requête, et **suppression** des voix custom (bouton 🗑)
- **Historique de session** des audios générés
- **Crédits Gradium** affichés en direct dans le header
- **Paramètres avancés Gradium** : padding bonus (vitesse), température, CFG (similarité voix)
- **Authentification** par identifiant/mot de passe (activable, désactivée en local pour la démo)
- Déployable sur **Railway** en un seul service

## Stack

- **Backend** : Python / FastAPI (`app/`) — clients REST `httpx` pour Gradium et Mistral
- **Front** : HTML/CSS/JS vanilla (`static/`) — thème dark « studio », responsive, sans build
- Un seul process sert l'API **et** le front

## Structure

```
├── app/
│   ├── main.py        # FastAPI : routes API + service du front statique
│   ├── config.py      # Variables d'environnement (.env)
│   ├── gradium.py     # Client REST Gradium (voix, crédits, TTS)
│   ├── mistral.py     # Client REST Mistral (voix, TTS Voxtral)
│   └── auth.py        # Login / session (cookie signé)
├── static/
│   ├── index.html     # SPA (login + studio)
│   ├── styles.css     # Thème dark
│   └── app.js         # Logique front
├── legacy_streamlit/  # Ancienne version Streamlit (archivée, ne pas utiliser)
├── requirements.txt
├── Procfile           # Commande de start (Railway / Heroku-like)
├── railway.json       # Config de déploiement Railway
└── .env               # Secrets (non commité) — voir .env.example
```

## Lancer en local

```bash
python -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt

cp .env.example .env   # puis remplis GRADIUM_API_KEY (et MISTRAL_API_KEY)

uvicorn app.main:app --host 0.0.0.0 --port 8000
# → http://localhost:8000
```

Pour la démo locale sans mot de passe : `AUTH_DISABLED=true` dans `.env`.

## Configuration (`.env`)

| Variable | Description |
|---|---|
| `GRADIUM_API_KEY` | Clé API Gradium (obligatoire pour l'onglet Gradium) |
| `MISTRAL_API_KEY` | Clé API Mistral « La Plateforme » (obligatoire pour l'onglet Mistral) |
| `GRADIUM_BASE_URL` | Défaut : `https://eu.api.gradium.ai/api` |
| `MISTRAL_BASE_URL` | Défaut : `https://api.mistral.ai/v1` |
| `AUTH_DISABLED` | `true` = pas de login (démo locale), `false` = login requis |
| `APP_USERS` | Comptes autorisés : `login:motdepasse,login2:motdepasse2` (ou `login = motdepasse`) |
| `SESSION_SECRET` | Secret de signature des cookies de session (valeur aléatoire en prod) |

## Déploiement sur Railway

1. Pousse le repo sur GitHub, puis **New Project → Deploy from GitHub repo** sur Railway.
2. Railway détecte Python (Nixpacks) ; `railway.json` / `Procfile` définissent la commande de start :
   `uvicorn app.main:app --host 0.0.0.0 --port $PORT`.
3. Dans **Variables**, ajoute :
   - `GRADIUM_API_KEY` = ta clé Gradium
   - `MISTRAL_API_KEY` = ta clé Mistral (optionnel)
   - `AUTH_DISABLED` = `false`
   - `APP_USERS` = `admin:ton-mot-de-passe`
   - `SESSION_SECRET` = une valeur aléatoire (`openssl rand -hex 32`)
4. Deploy → l'URL Railway sert directement l'interface avec le login activé.

## Notes APIs

- **Gradium** : REST `POST {base}/speech/tts` (header `x-api-key`), voix via `GET {base}/voices/`, crédits via `GET {base}/usages/credits`. Le paramètre `model_name` vaut `default` par défaut ; un ID personnalisé peut être saisi dans l'UI (option « Autre modèle »).
- **Mistral** : `POST {base}/audio/speech` (Bearer) avec `{model, input, voice_id, response_format}`, réponse JSON contenant `audio_data` en base64. Voix via `GET {base}/audio/voices`. Modèle actuel : `voxtral-mini-tts-3-1`.
- Les formats PCM/µ-law/A-law sont des formats bruts : pas de preview navigateur, téléchargement uniquement.
- **Création de voix** : `POST /api/gradium/voices` (multipart : `audio_file`, `name`, `language` requis, `description`, `start_s`) → transmis à Gradium `POST /voices/` ; `POST /api/mistral/voices` (mêmes champs UI + `languages`, `gender`) → transmis à Mistral `POST /v1/audio/voices` en JSON avec `sample_audio` en base64. Suppression : `DELETE /api/{provider}/voices/{id}`.

## Ancienne version

L'ancienne interface Streamlit est archivée dans `legacy_streamlit/` (conservée pour référence, non maintenue).

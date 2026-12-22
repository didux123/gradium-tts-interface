/* ============ Voice Studio — front logic ============ */
'use strict';

const $ = (sel) => document.querySelector(sel);

const state = {
  config: null,
  provider: 'gradium',
  voices: { gradium: [], mistral: [] },
  voicesError: { gradium: null, mistral: null },
  selectedVoice: { gradium: null, mistral: null },
  model: { gradium: 'default', mistral: 'voxtral-mini-tts-3-1' },
  customModel: { gradium: false, mistral: false },
  format: { gradium: 'wav', mistral: 'mp3' },
  history: [],
  modalFile: null,
};

const PLAYABLE = new Set(['wav', 'mp3', 'opus', 'flac']);
const EXT = {
  wav: 'wav', mp3: 'mp3', opus: 'ogg', flac: 'flac',
  pcm: 'pcm', pcm_16000: 'pcm', pcm_24000: 'pcm',
  ulaw_8000: 'ulaw', alaw_8000: 'alaw',
};
const FORMAT_HINTS = {
  wav: 'WAV — lisible dans le navigateur, qualité maximale.',
  mp3: 'MP3 — lisible partout, fichier léger.',
  opus: 'Opus (OGG) — lisible dans le navigateur, très compressé.',
  flac: 'FLAC — sans perte, lisible dans le navigateur.',
  pcm: 'PCM brut — téléchargement uniquement (pas de preview).',
  pcm_16000: 'PCM 16 kHz brut — téléchargement uniquement.',
  pcm_24000: 'PCM 24 kHz brut — téléchargement uniquement.',
  ulaw_8000: 'µ-law 8 kHz (téléphonie) — téléchargement uniquement.',
  alaw_8000: 'A-law 8 kHz (téléphonie) — téléchargement uniquement.',
};

/* ---------- Helpers ---------- */

async function api(path, options = {}) {
  const { headers: extraHeaders, ...rest } = options;
  const isForm = rest.body instanceof FormData;
  const headers = { ...(extraHeaders || {}) };
  if (!isForm && !headers['Content-Type']) headers['Content-Type'] = 'application/json';
  const res = await fetch(path, { ...rest, headers });
  if (res.status === 401) {
    showLogin();
    throw new Error('Session expirée, reconnecte-toi.');
  }
  if (!res.ok) {
    let msg = `Erreur HTTP ${res.status}`;
    try {
      const data = await res.json();
      if (data.detail) msg = typeof data.detail === 'string' ? data.detail : JSON.stringify(data.detail);
    } catch (e) { /* réponse non JSON */ }
    throw new Error(msg);
  }
  return res;
}

function toast(message, type = 'info', timeout = 6000) {
  const el = document.createElement('div');
  el.className = 'toast ' + type;
  el.textContent = message;
  $('#toasts').appendChild(el);
  setTimeout(() => el.remove(), timeout);
}

function fmtNumber(n) {
  return typeof n === 'number' ? n.toLocaleString('fr-FR') : '—';
}

function escapeHtml(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[c]));
}

function safeFilename(s) {
  return String(s || 'voix').replace(/[^a-zA-Z0-9_-]+/g, '_').slice(0, 40);
}

function timestampName() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

/* ---------- Views ---------- */

function showLogin() {
  $('#app-view').classList.add('hidden');
  $('#login-view').classList.remove('hidden');
}

function showApp() {
  $('#login-view').classList.add('hidden');
  $('#app-view').classList.remove('hidden');
}

/* ---------- Boot ---------- */

async function init() {
  try {
    const res = await api('/api/me');
    const me = await res.json();
    if (me.auth_required && !me.authenticated) {
      showLogin();
      return;
    }
    await boot();
  } catch (e) {
    showLogin();
  }
}

async function boot() {
  const res = await api('/api/config');
  state.config = await res.json();

  $('#user-name').textContent = state.config.user || 'local';
  const logoutBtn = $('#logout-btn');
  if (state.config.auth_required) logoutBtn.classList.remove('hidden');

  showApp();
  renderProvider();

  // Charge les voix des deux providers en parallèle + crédits Gradium
  await Promise.allSettled([
    loadVoices('gradium'),
    loadVoices('mistral'),
    loadCredits(),
  ]);
  renderVoiceList();
  updateGenerateState();
}

async function loadVoices(provider) {
  const listEl = $('#voice-list');
  if (provider === state.provider) {
    listEl.innerHTML = '<div class="voice-loading">Chargement des voix…</div>';
  }
  try {
    const res = await api(`/api/${provider}/voices`);
    const data = await res.json();
    state.voices[provider] = data.voices || [];
    state.voicesError[provider] = null;
    // Sélectionne la première voix par défaut si aucune sélection
    if (!state.selectedVoice[provider] && state.voices[provider].length) {
      state.selectedVoice[provider] = state.voices[provider][0].id;
    }
  } catch (e) {
    state.voices[provider] = [];
    state.voicesError[provider] = e.message;
  }
  if (provider === state.provider) renderVoiceList();
}

async function loadCredits() {
  const widget = $('#credits-widget');
  if (!state.config.providers.gradium.configured) return;
  try {
    const res = await api('/api/gradium/credits');
    const c = await res.json();
    const remaining = c.remaining_credits;
    const allocated = c.allocated_credits;
    widget.classList.remove('hidden');
    $('#credits-value').textContent = `${fmtNumber(remaining)} / ${fmtNumber(allocated)}`;
    const pct = allocated > 0 ? Math.max(0, Math.min(100, (remaining / allocated) * 100)) : 0;
    $('#credits-fill').style.width = pct + '%';
  } catch (e) {
    widget.classList.add('hidden');
  }
}

/* ---------- Rendu : provider ---------- */

function renderProvider() {
  const p = state.provider;
  const cfg = state.config.providers[p];

  document.querySelectorAll('.provider-tab').forEach((tab) => {
    tab.classList.toggle('active', tab.dataset.provider === p);
  });

  // Warning si provider non configuré
  const warn = $('#provider-warning');
  if (!cfg.configured) {
    warn.classList.remove('hidden');
    warn.innerHTML = p === 'mistral'
      ? 'Clé API Mistral manquante. Ajoute <code>MISTRAL_API_KEY</code> dans le fichier <code>.env</code> puis recharge la page.'
      : 'Clé API Gradium manquante. Ajoute <code>GRADIUM_API_KEY</code> dans le fichier <code>.env</code>.';
  } else {
    warn.classList.add('hidden');
  }

  // Modèles
  const modelSelect = $('#model-select');
  modelSelect.innerHTML = '';
  cfg.models.forEach((m) => {
    const opt = document.createElement('option');
    opt.value = m.id;
    opt.textContent = m.badge ? `${m.label} — ${m.badge}` : m.label;
    modelSelect.appendChild(opt);
  });
  const customOpt = document.createElement('option');
  customOpt.value = '__custom__';
  customOpt.textContent = 'Autre modèle (ID personnalisé)…';
  modelSelect.appendChild(customOpt);

  let current = state.model[p];
  let known = cfg.models.some((m) => m.id === current);
  // Si le modèle mémorisé n'existe plus dans la liste, on prend le premier (le plus récent)
  if (!known && !state.customModel[p] && cfg.models.length) {
    state.model[p] = cfg.models[0].id;
    current = state.model[p];
    known = true;
  }
  if (known && !state.customModel[p]) {
    modelSelect.value = current;
    $('#model-custom').classList.add('hidden');
  } else {
    state.customModel[p] = true;
    modelSelect.value = '__custom__';
    $('#model-custom').classList.remove('hidden');
    $('#model-custom').value = current;
  }
  updateModelDesc();

  // Formats
  const formatSelect = $('#format-select');
  formatSelect.innerHTML = '';
  cfg.formats.forEach((f) => {
    const opt = document.createElement('option');
    opt.value = f;
    opt.textContent = f;
    formatSelect.appendChild(opt);
  });
  formatSelect.value = state.format[p];
  updateFormatHint();

  // Paramètres avancés : Gradium seulement
  $('#gradium-advanced').classList.toggle('hidden', p !== 'gradium');
  $('#mistral-hint').classList.toggle('hidden', p !== 'mistral');
  // Barre de tags Voxtral au-dessus du texte : Mistral seulement
  $('#tags-bar').classList.toggle('hidden', p !== 'mistral');

  renderVoiceList();
  updateGenerateState();
}

function updateModelDesc() {
  const p = state.provider;
  const cfg = state.config.providers[p];
  const id = state.customModel[p] ? $('#model-custom').value.trim() : state.model[p];
  const m = cfg.models.find((x) => x.id === id);
  $('#model-desc').textContent = m ? (m.description || '') : (id ? `Modèle personnalisé : ${id}` : '');
}

function updateFormatHint() {
  const f = state.format[state.provider];
  $('#format-hint').textContent = FORMAT_HINTS[f] || '';
}

/* ---------- Rendu : liste des voix ---------- */

function renderVoiceList() {
  const p = state.provider;
  const listEl = $('#voice-list');
  const search = $('#voice-search').value.trim().toLowerCase();
  const customOnly = $('#custom-only').checked;

  let voices = state.voices[p];
  if (customOnly) voices = voices.filter((v) => v.is_custom);
  if (search) {
    voices = voices.filter((v) =>
      [v.name, v.language, v.country, v.description, v.id]
        .join(' ').toLowerCase().includes(search)
    );
  }

  $('#voice-count').textContent = state.voices[p].length
    ? `(${voices.length}/${state.voices[p].length})`
    : '';

  if (state.voicesError[p] && !state.voices[p].length) {
    listEl.innerHTML = `<div class="voice-empty">Impossible de charger les voix.<br>${escapeHtml(state.voicesError[p])}</div>`;
    return;
  }
  if (!state.voices[p].length) {
    listEl.innerHTML = '<div class="voice-loading">Chargement des voix…</div>';
    return;
  }
  if (!voices.length) {
    listEl.innerHTML = '<div class="voice-empty">Aucune voix ne correspond à ta recherche.</div>';
    return;
  }

  listEl.innerHTML = voices.map((v) => {
    const badges = [];
    if (v.language) badges.push(`<span class="badge badge-lang">${escapeHtml(v.language)}</span>`);
    if (v.is_custom) badges.push('<span class="badge badge-custom">Custom</span>');
    if (v.is_pro_clone) badges.push('<span class="badge badge-pro">Pro clone</span>');
    const selected = state.selectedVoice[p] === v.id ? ' selected' : '';
    const delBtn = v.is_custom
      ? `<button type="button" class="voice-delete" data-delete-id="${escapeHtml(v.id)}" title="Supprimer cette voix custom">🗑</button>`
      : '';
    return `
      <div class="voice-item${selected}" data-voice-id="${escapeHtml(v.id)}" role="button" tabindex="0">
        <div class="voice-main">
          <span class="voice-name">${escapeHtml(v.name)}</span>
          ${badges.join('')}
          ${delBtn}
        </div>
        ${v.description ? `<div class="voice-desc">${escapeHtml(v.description)}</div>` : ''}
        <div class="voice-id">${escapeHtml(v.id)}</div>
      </div>`;
  }).join('');

  listEl.querySelectorAll('.voice-item').forEach((el) => {
    el.addEventListener('click', () => {
      state.selectedVoice[p] = el.dataset.voiceId;
      renderVoiceList();
      updateGenerateState();
    });
  });
  listEl.querySelectorAll('.voice-delete').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      deleteVoice(state.provider, btn.dataset.deleteId);
    });
  });
}

/* ---------- Génération ---------- */

function updateGenerateState() {
  const p = state.provider;
  const cfg = state.config ? state.config.providers[p] : null;
  const btn = $('#generate-btn');
  const text = $('#text-input').value.trim();
  const voiceOk = !!state.selectedVoice[p];
  const configured = cfg ? cfg.configured : false;
  btn.disabled = !(text && voiceOk && configured);

  const hint = $('#generate-hint');
  if (!configured) {
    hint.textContent = p === 'mistral'
      ? 'Configure MISTRAL_API_KEY dans .env pour générer avec Mistral.'
      : 'Configure GRADIUM_API_KEY dans .env pour générer.';
  } else if (!voiceOk) {
    hint.textContent = 'Sélectionne une voix dans la liste.';
  } else if (!text) {
    hint.textContent = 'Écris un texte à synthétiser.';
  } else {
    hint.textContent = '';
  }
}

async function generate() {
  const p = state.provider;
  const text = $('#text-input').value.trim();
  const voiceId = state.selectedVoice[p];
  if (!text || !voiceId) return;

  const voice = state.voices[p].find((v) => v.id === voiceId);
  const voiceName = voice ? voice.name : voiceId;
  const model = state.customModel[p] ? $('#model-custom').value.trim() : state.model[p];
  const format = state.format[p];

  const btn = $('#generate-btn');
  btn.disabled = true;
  btn.querySelector('.btn-label').textContent = 'Génération en cours…';
  btn.querySelector('.spinner').classList.remove('hidden');

  try {
    let body;
    if (p === 'gradium') {
      body = {
        text,
        voice_id: voiceId,
        model_name: model || 'default',
        output_format: format,
        padding_bonus: parseFloat($('#slider-padding').value),
        temp: parseFloat($('#slider-temp').value),
        cfg_coef: parseFloat($('#slider-cfg').value),
      };
    } else {
      body = {
        text,
        voice_id: voiceId,
        model: model || 'voxtral-mini-tts-3-1',
        response_format: format,
      };
      if ($('#expressiveness-toggle').checked) {
        body.expressiveness = parseFloat($('#slider-expressiveness').value);
      }
      const lang = $('#mistral-language').value;
      if (lang) body.language = lang;
    }

    const res = await api(`/api/${p}/tts`, { method: 'POST', body: JSON.stringify(body) });
    const blob = await res.blob();
    const fmt = res.headers.get('X-Audio-Format') || format;

    const entry = {
      id: Date.now() + '-' + Math.random().toString(36).slice(2, 7),
      provider: p,
      voiceName,
      voiceId,
      model,
      format: fmt,
      text,
      blob,
      url: URL.createObjectURL(blob),
      time: new Date(),
    };
    state.history.unshift(entry);
    renderResult(entry);
    renderHistory();
    toast('Audio généré avec succès !', 'success');
    if (p === 'gradium') loadCredits();
  } catch (e) {
    toast(e.message, 'error', 9000);
  } finally {
    btn.querySelector('.btn-label').textContent = 'Générer la voix';
    btn.querySelector('.spinner').classList.add('hidden');
    updateGenerateState();
  }
}

/* ---------- Rendu : résultat & historique ---------- */

function providerBadge(p) {
  return p === 'gradium'
    ? '<span class="badge badge-gradium">Gradium</span>'
    : '<span class="badge badge-mistral">Mistral</span>';
}

function audioBlockHtml(entry) {
  if (PLAYABLE.has(entry.format)) {
    return `<audio controls preload="metadata" src="${entry.url}"></audio>`;
  }
  return `<div class="raw-note">Format ${escapeHtml(entry.format)} : preview non disponible dans le navigateur — utilise le bouton de téléchargement.</div>`;
}

function downloadName(entry) {
  const ext = EXT[entry.format] || entry.format;
  return `${entry.provider}_${safeFilename(entry.voiceName)}_${timestampName()}.${ext}`;
}

function renderResult(entry) {
  const card = $('#result-card');
  card.classList.remove('hidden');
  $('#result-meta').textContent =
    `${entry.provider === 'gradium' ? 'Gradium' : 'Mistral'} · ${entry.voiceName} · ${entry.format.toUpperCase()} · ${fmtNumber(entry.blob.size)} octets`;
  $('#result-player').innerHTML = `<div class="audio-block">${audioBlockHtml(entry)}</div>`;
  const dl = $('#result-download');
  dl.href = entry.url;
  dl.download = downloadName(entry);
}

function renderHistory() {
  const section = $('#history-section');
  if (!state.history.length) {
    section.classList.add('hidden');
    return;
  }
  section.classList.remove('hidden');
  $('#history-list').innerHTML = state.history.map((entry) => `
    <div class="history-item" data-entry-id="${entry.id}">
      <div class="history-top">
        ${providerBadge(entry.provider)}
        <span class="history-voice">${escapeHtml(entry.voiceName)}</span>
        <span class="badge badge-lang">${escapeHtml(entry.format)}</span>
        <span class="history-time">${entry.time.toLocaleTimeString('fr-FR')}</span>
      </div>
      <div class="history-text">« ${escapeHtml(entry.text)} »</div>
      <div class="history-actions">
        ${PLAYABLE.has(entry.format) ? `<audio controls preload="metadata" src="${entry.url}"></audio>` : ''}
        <a class="btn btn-secondary btn-sm" href="${entry.url}" download="${downloadName(entry)}">⬇️</a>
      </div>
    </div>`).join('');
}

/* ---------- Création / suppression de voix ---------- */

function fmtBytes(n) {
  if (n < 1024) return n + ' o';
  if (n < 1024 * 1024) return (n / 1024).toFixed(1) + ' Ko';
  return (n / (1024 * 1024)).toFixed(2) + ' Mo';
}

function openVoiceModal() {
  const p = state.provider;
  state.modalFile = null;
  $('#voice-form').reset();
  $('#voice-start').value = '0';
  $('#file-info').classList.add('hidden');
  $('#voice-form-error').classList.add('hidden');
  const dz = $('#dropzone');
  dz.classList.remove('has-file', 'dragover');
  $('#dropzone-label').innerHTML = 'Clique ici ou dépose ton fichier audio<br><span class="field-hint">WAV, MP3, OGG, FLAC, M4A… — idéalement ≥ 10 s de voix claire</span>';

  $('#modal-title').textContent = p === 'gradium' ? 'Créer une voix — Gradium' : 'Créer une voix — Mistral (Voxtral)';
  $('#modal-info-gradium').classList.toggle('hidden', p !== 'gradium');
  $('#modal-info-mistral').classList.toggle('hidden', p !== 'mistral');
  $('#gradium-field-lang').classList.toggle('hidden', p !== 'gradium');
  $('#gradium-field-start').classList.toggle('hidden', p !== 'gradium');
  $('#mistral-field-langs').classList.toggle('hidden', p !== 'mistral');
  $('#mistral-field-gender').classList.toggle('hidden', p !== 'mistral');

  $('#voice-modal').classList.remove('hidden');
  updatePayloadPreview();
  resetRecorder();
  switchSourceTab('file');
  setTimeout(() => $('#voice-name').focus(), 60);
}

function closeVoiceModal() {
  if (isRecording()) stopRecording(true);
  $('#voice-modal').classList.add('hidden');
  state.modalFile = null;
}

function handleVoiceFile(file, icon = '📄') {
  if (!file) return;
  state.modalFile = file;
  const dz = $('#dropzone');
  dz.classList.add('has-file');
  $('#dropzone-label').innerHTML = `${icon} <strong>${escapeHtml(file.name)}</strong> — ${fmtBytes(file.size)}`;

  // Durée du fichier si le navigateur sait la lire
  const info = $('#file-info');
  info.classList.remove('hidden');
  info.textContent = 'Lecture des métadonnées…';
  const url = URL.createObjectURL(file);
  const audio = new Audio();
  audio.preload = 'metadata';
  audio.onloadedmetadata = () => {
    URL.revokeObjectURL(url);
    const dur = audio.duration;
    if (isFinite(dur)) {
      let msg = `Durée détectée : ${dur.toFixed(1)} s`;
      if (state.provider === 'gradium' && dur < 10) {
        msg += " — ⚠️ moins de 10 s : Gradium recommande au moins ~10 s d'audio clair pour un clone instantané.";
      }
      info.textContent = msg;
    } else {
      info.textContent = "Durée illisible par le navigateur — le fichier sera envoyé tel quel à l'API.";
    }
    updatePayloadPreview();
  };
  audio.onerror = () => {
    URL.revokeObjectURL(url);
    info.textContent = "Format non prévisualisable par le navigateur — il sera quand même envoyé tel quel à l'API.";
    updatePayloadPreview();
  };
  audio.src = url;
  updatePayloadPreview();
}

function updatePayloadPreview() {
  const p = state.provider;
  const name = $('#voice-name').value.trim() || '(à remplir)';
  const desc = $('#voice-desc').value.trim();
  const file = state.modalFile;
  const fileDesc = file ? `${file.name} (${fmtBytes(file.size)})` : '(aucun fichier sélectionné)';
  let txt;
  if (p === 'gradium') {
    const start = $('#voice-start').value || '0';
    const lang = $('#voice-lang').value.trim() || '(requis)';
    const ext = file && file.name.includes('.') ? file.name.split('.').pop().toLowerCase() : 'wav';
    txt = `POST ${location.origin}/api/gradium/voices   (multipart/form-data)
  → transmis à Gradium : POST https://eu.api.gradium.ai/api/voices/
  Headers : x-api-key: ••••••••

  audio_file:   ${fileDesc}
  name:         "${name}"
  language:     "${lang}"
  description:  "${desc || '(vide)'}"
  start_s:      ${start}
  input_format: "${ext}"   (déduit de l'extension)`;
  } else {
    const langs = $('#voice-langs').value.split(',').map((s) => s.trim()).filter(Boolean);
    const gender = $('#voice-gender').value;
    const b64size = file ? Math.ceil(file.size / 3) * 4 : 0;
    txt = `POST ${location.origin}/api/mistral/voices   (multipart côté UI)
  → transmis à Mistral : POST https://api.mistral.ai/v1/audio/voices
  Headers : Authorization: Bearer ••••••••  ·  Content-Type: application/json

  {
    "name": "${name}",
    "sample_audio": "<base64 de ${fileDesc}${file ? ` — ~${fmtBytes(b64size)} une fois encodé` : ''}>",
    "sample_filename": "${file ? escapeHtml(file.name) : '(nom du fichier)'}",${langs.length ? `\n    "languages": [${langs.map((l) => `"${l}"`).join(', ')}],` : ''}${gender ? `\n    "gender": "${gender}",` : ''}
    "description": "${desc || '(vide)'}"
  }`;
  }
  $('#payload-preview').textContent = txt;
}

async function submitVoiceForm(e) {
  e.preventDefault();
  const p = state.provider;
  const errEl = $('#voice-form-error');
  errEl.classList.add('hidden');
  const file = state.modalFile;
  const name = $('#voice-name').value.trim();
  if (!file) {
    errEl.textContent = "Sélectionne d'abord un fichier audio.";
    errEl.classList.remove('hidden');
    return;
  }
  if (!name) {
    errEl.textContent = 'Le nom de la voix est requis.';
    errEl.classList.remove('hidden');
    return;
  }
  const lang = $('#voice-lang').value.trim();
  if (p === 'gradium' && !lang) {
    errEl.textContent = "La langue de l'échantillon est requise (ex. fr, en).";
    errEl.classList.remove('hidden');
    return;
  }

  const fd = new FormData();
  fd.append('audio_file', file, file.name);
  fd.append('name', name);
  fd.append('description', $('#voice-desc').value.trim());
  if (p === 'gradium') {
    fd.append('language', lang);
    fd.append('start_s', $('#voice-start').value || '0');
  } else {
    fd.append('languages', $('#voice-langs').value.trim());
    fd.append('gender', $('#voice-gender').value);
  }

  const btn = $('#voice-submit');
  btn.disabled = true;
  const oldLabel = btn.textContent;
  btn.textContent = 'Création en cours… (ça peut prendre un moment)';
  try {
    const res = await api(`/api/${p}/voices`, { method: 'POST', body: fd });
    const data = await res.json();
    const voice = data.voice || {};
    const newId = voice.uid || voice.voice_uid || voice.id || null;
    const newName = voice.name || name;
    closeVoiceModal();
    toast(`Voix « ${newName} » créée avec succès !`, 'success', 7000);
    await loadVoices(p);
    if (newId) state.selectedVoice[p] = newId;
    renderVoiceList();
    updateGenerateState();
  } catch (err) {
    errEl.textContent = err.message;
    errEl.classList.remove('hidden');
    toast(err.message, 'error', 9000);
  } finally {
    btn.disabled = false;
    btn.textContent = oldLabel;
  }
}

async function deleteVoice(provider, voiceId) {
  const voice = state.voices[provider].find((v) => v.id === voiceId);
  const label = voice ? voice.name : voiceId;
  if (!confirm(`Supprimer définitivement la voix « ${label} » ?\nCette action est irréversible.`)) return;
  try {
    await api(`/api/${provider}/voices/${encodeURIComponent(voiceId)}`, { method: 'DELETE' });
    toast(`Voix « ${label} » supprimée.`, 'info');
    if (state.selectedVoice[provider] === voiceId) state.selectedVoice[provider] = null;
    await loadVoices(provider);
    renderVoiceList();
    updateGenerateState();
  } catch (err) {
    toast(err.message, 'error', 9000);
  }
}

/* ---------- Enregistrement micro (création de voix) ---------- */

const rec = {
  stream: null, recorder: null, chunks: [], timer: null, startTime: 0,
  audioCtx: null, analyser: null, raf: null, recording: false,
};

function isRecording() { return rec.recording; }

function switchSourceTab(src) {
  if (isRecording()) stopRecording(true);
  document.querySelectorAll('.source-tab').forEach((t) => t.classList.toggle('active', t.dataset.source === src));
  $('#source-file').classList.toggle('hidden', src !== 'file');
  $('#source-record').classList.toggle('hidden', src !== 'record');
}

async function toggleRecording() {
  if (isRecording()) { stopRecording(); return; }
  await startRecording();
}

async function startRecording() {
  const errEl = $('#voice-form-error');
  errEl.classList.add('hidden');
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia || !window.MediaRecorder) {
    errEl.textContent = "L'enregistrement micro n'est pas supporté par ce navigateur.";
    errEl.classList.remove('hidden');
    return;
  }
  try {
    rec.stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
    });
  } catch (e) {
    errEl.textContent = "Micro inaccessible — autorise l'accès au micro dans les réglages de ton navigateur, puis réessaie.";
    errEl.classList.remove('hidden');
    return;
  }
  rec.chunks = [];
  let options;
  if (MediaRecorder.isTypeSupported('audio/webm;codecs=opus')) options = { mimeType: 'audio/webm;codecs=opus' };
  else if (MediaRecorder.isTypeSupported('audio/mp4')) options = { mimeType: 'audio/mp4' };
  try {
    rec.recorder = new MediaRecorder(rec.stream, options);
  } catch (e) {
    errEl.textContent = "Enregistrement non supporté par ce navigateur.";
    errEl.classList.remove('hidden');
    rec.stream.getTracks().forEach((t) => t.stop());
    return;
  }
  rec.recorder.ondataavailable = (e) => { if (e.data && e.data.size) rec.chunks.push(e.data); };
  rec.recorder.onstop = () => finalizeRecording();
  rec.recorder.start(250);
  rec.recording = true;
  rec.startTime = Date.now();
  rec.timer = setInterval(updateRecTimer, 200);
  updateRecTimer();
  setupLevelMeter();
  updateRecUI();
}

function stopRecording(discard = false) {
  if (rec.recorder && rec.recorder.state !== 'inactive') {
    if (discard) rec.recorder.onstop = null;
    rec.recorder.stop();
  }
  rec.recording = false;
  clearInterval(rec.timer);
  if (rec.raf) cancelAnimationFrame(rec.raf);
  if (rec.stream) rec.stream.getTracks().forEach((t) => t.stop());
  if (rec.audioCtx) { rec.audioCtx.close().catch(() => {}); rec.audioCtx = null; }
  $('#rec-level-fill').style.width = '0%';
  updateRecUI();
}

function updateRecTimer() {
  const s = Math.floor((Date.now() - rec.startTime) / 1000);
  $('#rec-timer').textContent =
    String(Math.floor(s / 60)).padStart(2, '0') + ':' + String(s % 60).padStart(2, '0');
}

function updateRecUI() {
  const btn = $('#rec-btn');
  btn.classList.toggle('recording', rec.recording);
  btn.title = rec.recording ? 'Arrêter' : 'Enregistrer';
  $('#rec-status').textContent = rec.recording
    ? 'Enregistrement en cours… clique sur le carré pour arrêter.'
    : (state.modalFile
      ? 'Audio prêt — tu peux réenregistrer ou créer la voix.'
      : "Clique sur le micro pour commencer l'enregistrement");
  document.querySelectorAll('.source-tab').forEach((t) => { t.disabled = rec.recording; });
}

function setupLevelMeter() {
  try {
    rec.audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    const src = rec.audioCtx.createMediaStreamSource(rec.stream);
    rec.analyser = rec.audioCtx.createAnalyser();
    rec.analyser.fftSize = 256;
    src.connect(rec.analyser);
    const data = new Uint8Array(rec.analyser.frequencyBinCount);
    const tick = () => {
      if (!rec.recording) return;
      rec.analyser.getByteTimeDomainData(data);
      let sum = 0;
      for (let i = 0; i < data.length; i++) { const v = (data[i] - 128) / 128; sum += v * v; }
      const rms = Math.sqrt(sum / data.length);
      $('#rec-level-fill').style.width = Math.min(100, Math.round(rms * 350)) + '%';
      rec.raf = requestAnimationFrame(tick);
    };
    tick();
  } catch (e) { /* vu-mètre optionnel */ }
}

async function finalizeRecording() {
  const mime = rec.recorder.mimeType || 'audio/webm';
  const blob = new Blob(rec.chunks, { type: mime });
  rec.chunks = [];
  let file;
  try {
    const wavBlob = await convertToWav(blob);
    file = new File([wavBlob], 'enregistrement.wav', { type: 'audio/wav' });
  } catch (e) {
    const ext = mime.includes('mp4') ? 'm4a' : 'webm';
    file = new File([blob], `enregistrement.${ext}`, { type: mime });
    toast('Conversion WAV impossible — envoi du format brut enregistré.', 'info');
  }
  $('#rec-audio').src = URL.createObjectURL(file);
  $('#rec-preview').classList.remove('hidden');
  handleVoiceFile(file, '🎙️');
  updateRecUI();
}

function resetRecorder() {
  if (isRecording()) stopRecording(true);
  $('#rec-preview').classList.add('hidden');
  $('#rec-audio').removeAttribute('src');
  $('#rec-timer').textContent = '00:00';
  $('#rec-level-fill').style.width = '0%';
  state.modalFile = null;
  $('#dropzone').classList.remove('has-file');
  $('#dropzone-label').innerHTML = 'Clique ici ou dépose ton fichier audio<br><span class="field-hint">WAV, MP3, OGG, FLAC, M4A… — idéalement ≥ 10 s de voix claire</span>';
  $('#file-info').classList.add('hidden');
  updateRecUI();
  updatePayloadPreview();
}

/* Convertit un blob audio (webm/opus, mp4…) en WAV mono 24 kHz 16 bits. */
async function convertToWav(blob) {
  const arrayBuf = await blob.arrayBuffer();
  const Ctx = window.AudioContext || window.webkitAudioContext;
  const ctx = new Ctx();
  try {
    const audioBuf = await ctx.decodeAudioData(arrayBuf);
    const targetRate = 24000;
    const ratio = audioBuf.sampleRate / targetRate;
    const newLength = Math.max(1, Math.round(audioBuf.length / ratio));
    const mono = new Float32Array(newLength);
    const chans = [];
    for (let c = 0; c < audioBuf.numberOfChannels; c++) chans.push(audioBuf.getChannelData(c));
    for (let i = 0; i < newLength; i++) {
      const pos = i * ratio;
      const i0 = Math.floor(pos);
      const i1 = Math.min(i0 + 1, audioBuf.length - 1);
      const frac = pos - i0;
      let s = 0;
      for (const d of chans) s += d[i0] * (1 - frac) + d[i1] * frac;
      mono[i] = s / chans.length;
    }
    return new Blob([encodeWavPcm16(mono, targetRate)], { type: 'audio/wav' });
  } finally {
    ctx.close().catch(() => {});
  }
}

/* Encode des samples float [-1,1] en WAV PCM 16 bits mono. */
function encodeWavPcm16(samples, sampleRate) {
  const buffer = new ArrayBuffer(44 + samples.length * 2);
  const view = new DataView(buffer);
  const writeStr = (off, s) => { for (let i = 0; i < s.length; i++) view.setUint8(off + i, s.charCodeAt(i)); };
  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + samples.length * 2, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);          // format PCM
  view.setUint16(22, 1, true);          // mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);          // block align
  view.setUint16(34, 16, true);         // bits per sample
  writeStr(36, 'data');
  view.setUint32(40, samples.length * 2, true);
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(44 + i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true);
  }
  return buffer;
}

/* ---------- Login ---------- */

async function handleLogin(e) {
  e.preventDefault();
  const btn = $('#login-btn');
  const errEl = $('#login-error');
  errEl.classList.add('hidden');
  btn.disabled = true;
  btn.textContent = 'Connexion…';
  try {
    await api('/api/login', {
      method: 'POST',
      body: JSON.stringify({
        username: $('#login-username').value.trim(),
        password: $('#login-password').value,
      }),
    });
    $('#login-password').value = '';
    await boot();
  } catch (err) {
    errEl.textContent = err.message;
    errEl.classList.remove('hidden');
  } finally {
    btn.disabled = false;
    btn.textContent = 'Se connecter';
  }
}

async function handleLogout() {
  try { await api('/api/logout', { method: 'POST' }); } catch (e) { /* ignore */ }
  state.history.forEach((h) => URL.revokeObjectURL(h.url));
  state.history = [];
  renderHistory();
  $('#result-card').classList.add('hidden');
  showLogin();
}

/* ---------- Events ---------- */

function bindEvents() {
  // Login
  $('#login-form').addEventListener('submit', handleLogin);
  $('#logout-btn').addEventListener('click', handleLogout);

  // Provider tabs
  document.querySelectorAll('.provider-tab').forEach((tab) => {
    tab.addEventListener('click', () => {
      closeVoiceModal();
      state.provider = tab.dataset.provider;
      renderProvider();
    });
  });

  // Création de voix (modale)
  $('#create-voice-btn').addEventListener('click', openVoiceModal);
  $('#modal-close').addEventListener('click', closeVoiceModal);
  $('#voice-modal').addEventListener('click', (e) => {
    if (e.target === $('#voice-modal')) closeVoiceModal();
  });
  const dz = $('#dropzone');
  dz.addEventListener('click', (e) => {
    if (e.target === $('#voice-file')) return; // évite la récursion
    $('#voice-file').click();
  });
  dz.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      $('#voice-file').click();
    }
  });
  $('#voice-file').addEventListener('change', (e) => handleVoiceFile(e.target.files[0]));
  ['dragenter', 'dragover'].forEach((ev) =>
    dz.addEventListener(ev, (e) => { e.preventDefault(); dz.classList.add('dragover'); })
  );
  ['dragleave', 'drop'].forEach((ev) =>
    dz.addEventListener(ev, (e) => { e.preventDefault(); dz.classList.remove('dragover'); })
  );
  dz.addEventListener('drop', (e) => {
    const f = e.dataTransfer.files && e.dataTransfer.files[0];
    if (f) handleVoiceFile(f);
  });
  $('#voice-form').addEventListener('submit', submitVoiceForm);

  // Source audio : fichier / enregistrement micro
  document.querySelectorAll('.source-tab').forEach((tab) => {
    tab.addEventListener('click', () => switchSourceTab(tab.dataset.source));
  });
  $('#rec-btn').addEventListener('click', toggleRecording);
  $('#rec-retry').addEventListener('click', resetRecorder);
  ['voice-name', 'voice-desc', 'voice-lang', 'voice-start', 'voice-langs', 'voice-gender'].forEach((id) => {
    const el = $('#' + id);
    el.addEventListener('input', updatePayloadPreview);
    el.addEventListener('change', updatePayloadPreview);
  });

  // Modèle
  $('#model-select').addEventListener('change', (e) => {
    const p = state.provider;
    if (e.target.value === '__custom__') {
      state.customModel[p] = true;
      $('#model-custom').classList.remove('hidden');
      $('#model-custom').focus();
    } else {
      state.customModel[p] = false;
      state.model[p] = e.target.value;
      $('#model-custom').classList.add('hidden');
    }
    updateModelDesc();
  });
  $('#model-custom').addEventListener('input', () => {
    state.model[state.provider] = $('#model-custom').value.trim();
    updateModelDesc();
  });

  // Voix : recherche + filtre custom
  $('#voice-search').addEventListener('input', renderVoiceList);
  $('#custom-only').addEventListener('change', renderVoiceList);

  // Format
  $('#format-select').addEventListener('change', (e) => {
    state.format[state.provider] = e.target.value;
    updateFormatHint();
  });

  // Sliders Gradium
  const bindSlider = (id, valId, digits) => {
    const el = $(id);
    const val = $(valId);
    const update = () => { val.textContent = parseFloat(el.value).toFixed(digits); };
    el.addEventListener('input', update);
    update();
  };
  bindSlider('#slider-padding', '#val-padding', 1);
  bindSlider('#slider-temp', '#val-temp', 2);
  bindSlider('#slider-cfg', '#val-cfg', 1);

  // Chips de tags Voxtral : insertion à la position du curseur dans le textarea
  document.querySelectorAll('#tag-chips .chip').forEach((chip) => {
    chip.addEventListener('click', () => {
      const ta = $('#text-input');
      const tag = chip.dataset.tag;
      const start = ta.selectionStart ?? ta.value.length;
      const end = ta.selectionEnd ?? ta.value.length;
      const before = ta.value.slice(0, start);
      const after = ta.value.slice(end);
      const needsSpace = before.length > 0 && !/[\s\n]$/.test(before);
      const insert = (needsSpace ? ' ' : '') + tag;
      ta.value = before + insert + after;
      ta.selectionStart = ta.selectionEnd = start + insert.length;
      ta.focus();
      ta.dispatchEvent(new Event('input'));
    });
  });

  // Expressivité Mistral (paramètre optionnel de la requête)
  const expToggle = $('#expressiveness-toggle');
  const expSlider = $('#slider-expressiveness');
  const expVal = $('#val-expressiveness');
  const updateExp = () => {
    expSlider.disabled = !expToggle.checked;
    expVal.textContent = parseFloat(expSlider.value).toFixed(1);
  };
  expToggle.addEventListener('change', updateExp);
  expSlider.addEventListener('input', updateExp);
  updateExp();

  // Texte
  $('#text-input').addEventListener('input', () => {
    $('#char-count').textContent = $('#text-input').value.length;
    updateGenerateState();
  });

  // Génération
  $('#generate-btn').addEventListener('click', generate);

  // Historique
  $('#clear-history').addEventListener('click', () => {
    state.history.forEach((h) => URL.revokeObjectURL(h.url));
    state.history = [];
    renderHistory();
    $('#result-card').classList.add('hidden');
  });
}

/* ---------- Start ---------- */

document.addEventListener('DOMContentLoaded', () => {
  bindEvents();
  init();
});

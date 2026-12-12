// Relieur — interface.
import { createEnv, openEpub, processEpub, previewHtml } from './core/epub.js';
import { THEMES } from './core/themes.js';
import { LANGS, langName } from './core/langs.js';
import { googleTranslator, ollamaTranslator, ollamaModels, normalizeOllamaUrl } from './core/translate.js';

const $ = (id) => document.getElementById(id);
const T = window.__TAURI__;
const env = createEnv({ DOMParser: window.DOMParser, XMLSerializer: window.XMLSerializer, JSZip: window.JSZip });

// ---------- pont natif (Tauri) avec repli navigateur ----------
async function http({ method, url, headers = [], body = null, timeout = 120 }) {
  if (T?.core?.invoke) {
    return T.core.invoke('http_request', { method, url, headers, body, timeoutSecs: timeout });
  }
  const r = await fetch(url, { method, headers: Object.fromEntries(headers), body });
  return { status: r.status, body: await r.text() };
}
async function saveBytes(bytes, defaultName) {
  if (T?.core?.invoke) {
    const opts = { defaultPath: defaultName, filters: [{ name: 'EPUB', extensions: ['epub'] }] };
    const path = T.dialog?.save ? await T.dialog.save(opts) : await T.core.invoke('plugin:dialog|save', { options: opts });
    if (!path) return null;
    await T.core.invoke('save_bytes', bytes, { headers: { 'x-path': encodeURIComponent(path) } });
    return path;
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([bytes], { type: 'application/epub+zip' }));
  a.download = defaultName; a.click();
  return defaultName;
}

// ---------- cache des traductions (IndexedDB) : permet de reprendre après une coupure ----------
const cache = (() => {
  let dbp = null;
  const db = () => dbp || (dbp = new Promise((res, rej) => {
    const r = indexedDB.open('relieur-cache', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('tr');
    r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
  }));
  const tx = async (mode, fn) => { const d = await db(); return new Promise((res, rej) => { const t = d.transaction('tr', mode); const q = fn(t.objectStore('tr')); t.oncomplete = () => res(q?.result); t.onerror = () => rej(t.error); }); };
  return {
    get: async (k) => { try { return await tx('readonly', (s) => s.get(k)); } catch { return null; } },
    set: async (k, v) => { try { await tx('readwrite', (s) => s.put(v, k)); } catch { /* ignore */ } },
  };
})();

// ---------- état ----------
const store = {
  load() { try { return JSON.parse(localStorage.getItem('relieur') || '{}'); } catch { return {}; } },
  save(s) { try { localStorage.setItem('relieur', JSON.stringify(s)); } catch { /* ignore */ } },
};
const S = Object.assign({
  action: 'translate', source: 'auto', target: 'fr', engine: 'google', olUrl: 'http://localhost:11434', olModel: '',
  trOutput: 'target', clOutput: 'target', order: 'tr-first', theme: 'cyberpunk',
  layout: { size: 'normal', lineHeight: 1.55, justify: true, paragraphs: 'retrait' }, typography: true, pv: 'jour',
}, store.load());
let book = null, fileName = '', result = null, abort = null;

// ---------- démo pour l'aperçu (texte original) ----------
const DEMO = [
  'La pluie avait cessé vers minuit, mais la ville continuait de ruisseler sous les enseignes. Mara remonta le col de sa veste et traversa la place sans se presser.',
  'Au troisième étage, une fenêtre restait allumée. Elle savait que quelqu’un l’attendait là-haut, et que cette personne n’aimait pas attendre.',
  '« Tu es en retard », dit la voix avant même qu’elle ait refermé la porte.',
  '« Je suis exactement à l’heure. C’est toi qui es en avance. »',
  'Le matin trouva la pièce vide. Sur la table, une tasse encore tiède, un plan griffonné au crayon et, au milieu, une clé qu’elle n’avait jamais vue.',
  'Elle la fit tourner entre ses doigts un long moment, puis la glissa dans sa poche. Certaines portes ne s’ouvrent qu’une fois.',
];
const DEMO_SRC = [
  'The rain had stopped around midnight, but the city kept dripping under the signs. Mara turned up her collar and crossed the square without hurrying.',
  'On the third floor, one window was still lit. She knew someone was waiting up there, and that this person did not like to wait.',
  '“You’re late,” the voice said before she had even closed the door.',
  '“I’m exactly on time. You’re the one who’s early.”',
  'Morning found the room empty. On the table, a cup still warm, a map scribbled in pencil and, in the middle, a key she had never seen.',
  'She turned it between her fingers for a long while, then slipped it into her pocket. Some doors only open once.',
];

// ---------- construction de l'UI ----------
function seg(id, value, onChange) {
  const el = $(id);
  const set = (v) => { for (const b of el.querySelectorAll('button')) b.classList.toggle('on', b.dataset.v === v); };
  set(value);
  el.addEventListener('click', (e) => { const b = e.target.closest('button'); if (!b) return; set(b.dataset.v); onChange(b.dataset.v); });
  return set;
}

function fillLangs() {
  const src = $('src-lang'), tgt = $('tgt-lang');
  src.innerHTML = '<option value="auto">Détection auto</option>' + LANGS.map(([c, n]) => `<option value="${c}">${n}</option>`).join('');
  tgt.innerHTML = LANGS.map(([c, n]) => `<option value="${c}">${n}</option>`).join('');
  src.value = S.source; tgt.value = S.target;
  src.onchange = () => { S.source = src.value; persist(); };
  tgt.onchange = () => { S.target = tgt.value; persist(); };
}

function buildThemes() {
  const wrap = $('themes');
  const list = [...Object.entries(THEMES), ['origin', { label: 'D’origine', desc: 'Garde la mise en page du livre telle quelle' }]];
  const sw = {
    cyberpunk: '<span style="font-family:\'Chakra Petch\';letter-spacing:.15em;font-size:13px">NEO</span>',
    classique: '<span style="font-family:Georgia,serif;font-variant:small-caps;font-size:17px">Aa</span>',
    minimal: '<span style="font-family:system-ui;font-size:16px;opacity:.75">Aa</span>',
    lisibilite: '<span style="font-family:Verdana,sans-serif;font-weight:700;font-size:16px;letter-spacing:.05em">Aa</span>',
    origin: '<span style="font-size:15px;opacity:.6">◌</span>',
  };
  wrap.innerHTML = list.map(([id, t]) => `<button class="theme" data-v="${id}"><div class="sw">${sw[id]}</div><b>${t.label}</b></button>`).join('');
  const desc = document.createElement('div'); desc.className = 'theme-desc'; wrap.after(desc);
  const set = (v) => {
    for (const b of wrap.querySelectorAll('.theme')) b.classList.toggle('on', b.dataset.v === v);
    desc.textContent = v === 'origin' ? 'Garde la mise en page du livre telle quelle.' : THEMES[v].desc + '.';
    $('settings').classList.toggle('dim', v === 'origin');
    const forced = v !== 'origin' && THEMES[v].forced;
    $('paras').closest('.row').classList.toggle('locked', !!forced);
    $('justify').closest('.tog').classList.toggle('locked', !!forced);
  };
  set(S.theme);
  wrap.addEventListener('click', (e) => { const b = e.target.closest('.theme'); if (!b) return; S.theme = b.dataset.v; set(S.theme); persist(); preview(); });
}

function refreshVisibility() {
  $('opt-translate').classList.toggle('hidden', S.action !== 'translate');
  $('opt-clean').classList.toggle('hidden', S.action !== 'clean');
  $('ollama-box').classList.toggle('hidden', S.engine !== 'ollama');
  const out = currentOutput();
  $('order-row').classList.toggle('hidden', !(S.action !== 'restyle' && out === 'bilingual'));
  updateGo();
}
function currentOutput() { return S.action === 'translate' ? S.trOutput : S.action === 'clean' ? S.clOutput : 'target'; }

function updateGo() {
  const go = $('go');
  if (!book) { go.disabled = true; go.textContent = 'Choisis d’abord un EPUB'; return; }
  if (S.action === 'clean' && !book.bilingual) { go.disabled = true; go.textContent = 'Ce livre n’est pas un bilingue Ebook Translator'; return; }
  if (S.action === 'translate' && S.engine === 'ollama' && !S.olModel) { go.disabled = true; go.textContent = 'Connecte Ollama et choisis un modèle'; return; }
  go.disabled = false;
  go.textContent = S.action === 'translate' ? `Traduire en ${langName(S.target).toLowerCase()}` : S.action === 'clean' ? 'Nettoyer le livre' : 'Appliquer la mise en page';
}

function persist() { store.save(S); refreshVisibility(); }

// ---------- aperçu ----------
const PV_COLORS = { jour: ['#fbf8f1', '#1d1d1d'], sepia: ['#f1e5cc', '#3b2f22'], nuit: ['#111315', '#cfd3d6'] };
function preview() {
  const bi = S.action !== 'restyle' && currentOutput() === 'bilingual';
  let paras;
  if (bi) paras = DEMO.map((t, i) => ({ tr: t, src: DEMO_SRC[i] }));
  else if (book && book.sample.length >= 6 && S.action === 'restyle') paras = book.sample.slice(0, 8);
  else paras = DEMO;
  const fontBase = new URL('fonts/', location.href).href;
  let html = previewHtml(S.theme, S.layout, fontBase, paras, { bilingual: bi, order: S.order, chapter: 'Chapitre un' });
  const [bg, fg] = PV_COLORS[S.pv];
  html = html.replace('</head>', `<style>html{background:${bg};color:${fg}} body{padding:7% 8%;} h1,h2,h3{margin-top:8%!important}</style></head>`);
  const f = $('pv');
  f.style.background = bg;
  f.srcdoc = html;
}

// ---------- chargement du livre ----------
async function loadFile(file) {
  hideError();
  try {
    const buf = new Uint8Array(await file.arrayBuffer());
    book = await openEpub(buf, env);
    fileName = file.name.replace(/\.epub$/i, '');
    result = null;
    $('drop').classList.add('hidden'); $('book').classList.remove('hidden');
    $('b-title').textContent = book.meta.title || fileName;
    $('b-sub').textContent = [book.meta.creator, book.meta.language && `langue : ${langName(book.meta.language.slice(0, 2)) || book.meta.language}`, `${book.paragraphs.toLocaleString('fr')} paragraphes`].filter(Boolean).join(' · ');
    const badges = [`<span class="badge">EPUB ${book.meta.version.slice(0, 1)}</span>`];
    if (book.bilingual) badges.push(`<span class="badge hot">bilingue ${book.bilingual.lang}</span>`);
    $('b-badges').innerHTML = badges.join('');
    if (book.bilingual) { S.action = 'clean'; setAction('clean'); $('clean-hint').textContent = `Ce livre contient déjà une traduction (${langName(book.bilingual.lang.slice(0, 2))}) à côté de l’original. Choisis ce que tu veux garder.`; }
    $('done').classList.add('hidden'); $('run').classList.add('hidden'); $('go').classList.remove('hidden');
    persist(); preview();
  } catch (e) {
    showError('Impossible de lire ce fichier : ' + (e.message || e));
  }
}

function showError(m) { const e = $('err'); e.textContent = m; e.classList.remove('hidden'); }
function hideError() { $('err').classList.add('hidden'); }

// ---------- Ollama ----------
async function connectOllama() {
  const st = $('ol-status');
  S.olUrl = normalizeOllamaUrl($('ol-url').value); $('ol-url').value = S.olUrl;
  st.className = 'hint'; st.textContent = 'Connexion…';
  try {
    const models = await ollamaModels(http, S.olUrl);
    const sel = $('ol-model');
    if (!models.length) { sel.innerHTML = '<option value="">Aucun modèle installé</option>'; st.className = 'hint bad'; st.textContent = 'Ollama répond, mais aucun modèle n’est installé (ex. : ollama pull qwen3:8b).'; S.olModel = ''; persist(); return; }
    sel.innerHTML = models.map((m) => `<option>${m}</option>`).join('');
    if (!models.includes(S.olModel)) S.olModel = models[0];
    sel.value = S.olModel;
    st.className = 'hint ok'; st.textContent = `Connecté ✓ ${models.length} modèle(s) disponible(s).`;
  } catch (e) {
    S.olModel = '';
    st.className = 'hint bad';
    st.textContent = `Pas de réponse de ${S.olUrl}. Ollama est-il lancé ? Sur un autre PC, il faut OLLAMA_HOST=0.0.0.0 et le pare-feu ouvert (port 11434).`;
  }
  persist();
}

// ---------- traitement ----------
function fmtEta(s) { if (s == null) return ''; if (s < 60) return `${s} s`; const m = Math.round(s / 60); return m < 60 ? `≈ ${m} min` : `≈ ${Math.floor(m / 60)} h ${m % 60} min`; }

async function run() {
  if (!book) return;
  hideError();
  $('go').classList.add('hidden'); $('done').classList.add('hidden'); $('run').classList.remove('hidden');
  $('fill').style.width = '0%'; $('r-msg').textContent = 'Préparation…'; $('r-count').textContent = '';
  abort = new AbortController();
  const out = currentOutput();
  const opts = { action: S.action, source: S.source, target: S.target, output: out, order: S.order, theme: S.theme, layout: S.layout, typography: S.typography };
  let translator = null;
  if (S.action === 'translate') {
    translator = S.engine === 'ollama'
      ? ollamaTranslator(http, { baseUrl: S.olUrl, model: S.olModel, source: S.source, target: S.target })
      : googleTranslator(http, { source: S.source, target: S.target });
  }
  try {
    // le livre est relu à chaque fois : on peut relancer avec d'autres réglages
    const fresh = await openEpub(await book.zip.generateAsync({ type: 'uint8array' }), env);
    result = await processEpub(fresh, opts, {
      translator, cache, signal: abort.signal,
      fonts: async (f) => new Uint8Array(await (await fetch('fonts/' + f)).arrayBuffer()),
      onProgress: (p) => {
        const pct = p.total ? Math.round((p.done / p.total) * 100) : 0;
        if (p.phase === 'translate') {
          $('fill').style.width = pct + '%';
          $('r-msg').textContent = p.message;
          $('r-count').textContent = `${p.done.toLocaleString('fr')} / ${p.total.toLocaleString('fr')}  ${fmtEta(p.eta)}`;
        } else { $('r-msg').textContent = p.message; if (p.phase === 'zip') $('fill').style.width = '100%'; }
      },
    });
    $('run').classList.add('hidden'); $('done').classList.remove('hidden');
    const kb = Math.round(result.length / 1024);
    $('d-msg').textContent = `Terminé — ${kb.toLocaleString('fr')} Ko`;
  } catch (e) {
    $('run').classList.add('hidden'); $('go').classList.remove('hidden');
    showError(e.message === 'Annulé' ? 'Annulé. Les paragraphes déjà traduits sont gardés en mémoire : relancer reprendra là où ça s’est arrêté.' : 'Erreur : ' + (e.message || e) + ' — tu peux relancer, le travail déjà fait est gardé.');
  }
}

function outName() {
  const base = (book.meta.title || fileName).replace(/[^\p{L}\p{N} ._-]+/gu, ' ').replace(/\s+/g, ' ').trim();
  const author = (book.meta.creator || '').replace(/[^\p{L}\p{N} ._-]+/gu, ' ').trim();
  const out = currentOutput();
  const tag = S.action === 'restyle' ? S.theme : out === 'bilingual' ? 'bilingue' : out === 'source' ? 'original' : S.action === 'clean' ? (book.bilingual?.lang || S.target).toUpperCase() : S.target.toUpperCase();
  return `${base}${author ? ' - ' + author : ''} (${tag}).epub`;
}

// ---------- branchements ----------
let setAction;
function init() {
  fillLangs();
  buildThemes();
  setAction = seg('action', S.action, (v) => { S.action = v; persist(); preview(); });
  seg('engine', S.engine, (v) => { S.engine = v; persist(); if (v === 'ollama' && !S.olModel) connectOllama(); });
  $('engine').addEventListener('click', (e) => { const b = e.target.closest('.engine'); if (!b) return; for (const x of $('engine').children) x.classList.toggle('on', x === b); });
  for (const x of $('engine').children) x.classList.toggle('on', x.dataset.v === S.engine);
  seg('tr-output', S.trOutput, (v) => { S.trOutput = v; persist(); preview(); });
  seg('cl-output', S.clOutput, (v) => { S.clOutput = v; persist(); preview(); });
  seg('order', S.order, (v) => { S.order = v; persist(); preview(); });
  seg('size', S.layout.size, (v) => { S.layout.size = v; persist(); preview(); });
  seg('paras', S.layout.paragraphs, (v) => { S.layout.paragraphs = v; persist(); preview(); });
  seg('pv-mode', S.pv, (v) => { S.pv = v; persist(); preview(); });
  $('lh').value = S.layout.lineHeight; $('lh-v').textContent = S.layout.lineHeight;
  $('lh').oninput = () => { S.layout.lineHeight = +$('lh').value; $('lh-v').textContent = $('lh').value; persist(); preview(); };
  $('justify').checked = S.layout.justify; $('justify').onchange = () => { S.layout.justify = $('justify').checked; persist(); preview(); };
  $('typo').checked = S.typography; $('typo').onchange = () => { S.typography = $('typo').checked; persist(); };
  $('ol-url').value = S.olUrl;
  $('ol-test').onclick = connectOllama;
  $('ol-model').onchange = () => { S.olModel = $('ol-model').value; persist(); };
  if (S.olModel) $('ol-model').innerHTML = `<option>${S.olModel}</option>`;

  $('file').onchange = () => { if ($('file').files[0]) loadFile($('file').files[0]); };
  $('b-change').onclick = () => { $('file').value = ''; $('file').click(); };
  const drop = $('drop');
  for (const ev of ['dragenter', 'dragover']) document.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.add('over'); });
  for (const ev of ['dragleave', 'drop']) document.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.remove('over'); });
  document.addEventListener('drop', (e) => { const f = e.dataTransfer?.files?.[0]; if (f) loadFile(f); });

  $('go').onclick = run;
  $('cancel').onclick = () => abort && abort.abort();
  $('again').onclick = () => { $('done').classList.add('hidden'); $('go').classList.remove('hidden'); };
  $('save').onclick = async () => {
    try { const p = await saveBytes(result, outName()); if (p) $('d-msg').textContent = 'Enregistré ✓ ' + String(p).split(/[\\/]/).pop(); }
    catch (e) { showError('Enregistrement impossible : ' + (e.message || e)); }
  };
  if (T?.app?.getVersion) T.app.getVersion().then((v) => { $('ver').textContent = 'v' + v; }).catch(() => {});
  refreshVisibility(); preview();
  if (S.engine === 'ollama' && S.action === 'translate') connectOllama();
}
init();

// Relieur — moteurs de traduction.
// `http` est injecté : ({ method, url, headers: [[k, v]], body, timeout }) => Promise<{ status, body }>
import { langName } from './langs.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------- Google Traduction (point d'accès gratuit utilisé par Ebook Translator) ----------
export function googleTranslator(http, { source = 'auto', target }) {
  const gl = (c) => (c === 'he' ? 'iw' : c);
  const tr = {
    id: 'google',
    maxChars: 3800,
    maxItems: 40,
    concurrency: 2,
    async call(text) {
      const url = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=${encodeURIComponent(gl(source))}&tl=${encodeURIComponent(gl(target))}&dt=t`;
      const r = await http({
        method: 'POST', url, timeout: 60,
        headers: [['Content-Type', 'application/x-www-form-urlencoded;charset=UTF-8'], ['User-Agent', 'Mozilla/5.0']],
        body: 'q=' + encodeURIComponent(text),
      });
      if (r.status === 429) throw new Error('Google limite les requêtes (429) — pause puis nouvel essai');
      if (r.status !== 200) throw new Error(`Google a répondu ${r.status}`);
      const j = JSON.parse(r.body);
      await sleep(250);
      return (j[0] || []).map((s) => (s && s[0]) || '').join('');
    },
    async translateBatch(texts) {
      const out = await tr.call(texts.join('\n'));
      const lines = out.split('\n').map((s) => s.trim());
      if (lines.length === texts.length) return lines;
      if (texts.length === 1) return [out.replace(/\s*\n\s*/g, ' ').trim()];
      const res = [];
      for (const t of texts) res.push((await tr.call(t)).replace(/\s*\n\s*/g, ' ').trim());
      return res;
    },
  };
  return tr;
}

// ---------- Ollama (local ou sur un autre PC du réseau) ----------
export function normalizeOllamaUrl(u) {
  u = (u || '').trim() || 'http://localhost:11434';
  if (!/^https?:\/\//i.test(u)) u = 'http://' + u;
  if (!/:\d+(\/|$)/.test(u.replace(/^https?:\/\//, ''))) u = u.replace(/\/+$/, '') + ':11434';
  return u.replace(/\/+$/, '');
}

export async function ollamaModels(http, baseUrl) {
  const r = await http({ method: 'GET', url: normalizeOllamaUrl(baseUrl) + '/api/tags', headers: [], timeout: 8 });
  if (r.status !== 200) throw new Error(`Ollama a répondu ${r.status}`);
  return (JSON.parse(r.body).models || []).map((m) => m.name).sort();
}

function cleanOutput(s) {
  s = (s || '').replace(/<think>[\s\S]*?<\/think>/g, '').trim();
  s = s.replace(/^(?:translation|traduction)\s*:\s*/i, '');
  if (/^".*"$/s.test(s) && !s.slice(1, -1).includes('"')) s = s.slice(1, -1);
  return s.trim();
}

export function ollamaTranslator(http, { baseUrl, model, source = 'auto', target, temperature = 0.2 }) {
  const url = normalizeOllamaUrl(baseUrl) + '/api/chat';
  const tl = langName(target, true);
  const sl = source && source !== 'auto' ? ` from ${langName(source, true)}` : '';
  const system = `You are a professional literary translator. Translate the text${sl} into ${tl}. ` +
    `Preserve meaning, tone, register and rhythm. Use dialogue punctuation that is natural in ${tl}` +
    (target === 'fr' ? ' (French guillemets « » and typography)' : '') +
    `. Keep character names, invented words and brand names unchanged. Never summarise, never skip, never add notes or comments.`;
  let useThink = true;

  async function chat(messages, format) {
    const body = { model, stream: false, messages, options: { temperature, num_ctx: 8192 }, keep_alive: '30m' };
    if (format) body.format = format;
    if (useThink) body.think = false;
    let r = await http({ method: 'POST', url, headers: [['Content-Type', 'application/json']], body: JSON.stringify(body), timeout: 600 });
    if (r.status === 400 && /think/i.test(r.body) && useThink) {
      useThink = false; delete body.think;
      r = await http({ method: 'POST', url, headers: [['Content-Type', 'application/json']], body: JSON.stringify(body), timeout: 600 });
    }
    if (r.status === 404) throw new Error(`Modèle « ${model} » introuvable dans Ollama`);
    if (r.status !== 200) throw new Error(`Ollama a répondu ${r.status} ${r.body.slice(0, 120)}`);
    return JSON.parse(r.body).message?.content || '';
  }

  const tr = {
    id: `ollama:${model}`,
    maxChars: 1600,
    maxItems: 8,
    concurrency: 1,
    async one(text) {
      const c = await chat([{ role: 'system', content: system },
        { role: 'user', content: `Translate into ${tl}. Output only the translation.\n\n${text}` }]);
      return cleanOutput(c) || text;
    },
    async translateBatch(texts) {
      if (texts.length === 1) return [await tr.one(texts[0])];
      const schema = { type: 'object', properties: { translations: { type: 'array', items: { type: 'string' } } }, required: ['translations'] };
      try {
        const c = await chat([{ role: 'system', content: system }, {
          role: 'user',
          content: `Translate each passage of this JSON array into ${tl}. Return JSON {"translations": [...]} with exactly ${texts.length} strings, in the same order, one per passage.\n\n` + JSON.stringify(texts),
        }], schema);
        const arr = JSON.parse(cleanOutput(c)).translations;
        if (Array.isArray(arr) && arr.length === texts.length && arr.every((x) => typeof x === 'string' && x.trim())) return arr.map(cleanOutput);
      } catch (e) {
        if (/introuvable|ECONNREFUSED|connect/i.test(String(e.message))) throw e;
      }
      const res = [];
      for (const t of texts) res.push(await tr.one(t));
      return res;
    },
  };
  return tr;
}

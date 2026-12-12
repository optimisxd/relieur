// Relieur — moteur EPUB.
// Fonctionne dans le navigateur (webview Tauri) et dans Node (tests) : on n'utilise que des API DOM de base.
import { THEMES, buildCss, fontFilesFor } from './themes.js';

const XHTML = 'http://www.w3.org/1999/xhtml';
const OPFNS = 'http://www.idpf.org/2007/opf';
const DCNS = 'http://purl.org/dc/elements/1.1/';

const BLOCK_ALL = new Set(['p', 'div', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'li', 'ul', 'ol', 'dl', 'dt', 'dd', 'table',
  'thead', 'tbody', 'tfoot', 'tr', 'td', 'th', 'caption', 'blockquote', 'pre', 'section', 'article', 'aside',
  'header', 'footer', 'nav', 'figure', 'figcaption', 'hr', 'main', 'address']);
const LEAF = new Set(['p', 'div', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'li', 'dt', 'dd', 'td', 'th', 'caption',
  'blockquote', 'figcaption', 'address']);
const PAIR_BLOCKS = new Set(['p', 'div', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'li', 'dt', 'dd', 'td', 'th',
  'caption', 'blockquote', 'figcaption', 'pre', 'section', 'table']);
const WRAPPERS = new Set(['i', 'em', 'b', 'strong', 'span', 'a', 'small', 'cite', 'q', 'u', 'big', 'sup', 'sub']);
const SKIP = new Set(['pre', 'code', 'script', 'style', 'svg', 'math', 'kbd', 'samp', 'tt']);

// ---------- petites aides DOM ----------
const lname = (n) => (n.localName || n.nodeName || '').toLowerCase().replace(/^.*:/, '');
const isEl = (n) => n && n.nodeType === 1;
const norm = (s) => (s || '').replace(/\s+/g, ' ').trim();
function kids(el) { const a = []; for (let c = el.firstChild; c; c = c.nextSibling) if (c.nodeType === 1) a.push(c); return a; }
function prevEl(el) { let p = el.previousSibling; while (p && p.nodeType !== 1) p = p.previousSibling; return p; }
function allEls(root) {
  const out = [];
  (function rec(n) { for (let c = n.firstChild; c; c = c.nextSibling) if (c.nodeType === 1) { out.push(c); rec(c); } })(root);
  return out;
}
function textNodes(root, skipSet) {
  const out = [];
  (function rec(n) {
    for (let c = n.firstChild; c; c = c.nextSibling) {
      if (c.nodeType === 3) out.push(c);
      else if (c.nodeType === 1 && !(skipSet && skipSet.has(lname(c)))) rec(c);
    }
  })(root);
  return out;
}
function ancestors(el) { const a = []; let p = el.parentNode; while (p && p.nodeType === 1) { a.push(p); p = p.parentNode; } return a; }
function hasBlockDesc(el) { return allEls(el).some((d) => BLOCK_ALL.has(lname(d))); }
function hasMedia(el) { return allEls(el).some((d) => ['img', 'image', 'svg', 'math', 'video', 'audio', 'object'].includes(lname(d))); }
function setText(el, s) { while (el.firstChild) el.removeChild(el.firstChild); el.appendChild(el.ownerDocument.createTextNode(s)); }
function addClass(el, c) { const v = (el.getAttribute('class') || '').split(/\s+/).filter(Boolean); if (!v.includes(c)) v.push(c); el.setAttribute('class', v.join(' ')); }
function remove(el) { if (el && el.parentNode) el.parentNode.removeChild(el); }
function getBody(doc) { return doc.getElementsByTagName('body')[0] || doc.getElementsByTagNameNS(XHTML, 'body')[0]; }
function getHead(doc) { return doc.getElementsByTagName('head')[0] || doc.getElementsByTagNameNS(XHTML, 'head')[0]; }
function mk(doc, name) { return doc.createElementNS(XHTML, name); }
function dirname(p) { const i = p.lastIndexOf('/'); return i < 0 ? '' : p.slice(0, i + 1); }
function resolvePath(base, href) {
  const parts = (base + href.split('#')[0]).split('/');
  const out = [];
  for (const s of parts) { if (s === '..') out.pop(); else if (s !== '.' && s !== '') out.push(s); }
  return decodeURIComponent(out.join('/'));
}
function relPath(fromFile, toFile) {
  const a = dirname(fromFile).split('/').filter(Boolean), b = toFile.split('/');
  let i = 0; while (i < a.length && i < b.length - 1 && a[i] === b[i]) i++;
  return '../'.repeat(a.length - i) + b.slice(i).join('/');
}

// ---------- entités HTML non définies en XML ----------
const L1 = 'nbsp iexcl cent pound curren yen brvbar sect uml copy ordf laquo not shy reg macr deg plusmn sup2 sup3 acute micro para middot cedil sup1 ordm raquo frac14 frac12 frac34 iquest Agrave Aacute Acirc Atilde Auml Aring AElig Ccedil Egrave Eacute Ecirc Euml Igrave Iacute Icirc Iuml ETH Ntilde Ograve Oacute Ocirc Otilde Ouml times Oslash Ugrave Uacute Ucirc Uuml Yacute THORN szlig agrave aacute acirc atilde auml aring aelig ccedil egrave eacute ecirc euml igrave iacute icirc iuml eth ntilde ograve oacute ocirc otilde ouml divide oslash ugrave uacute ucirc uuml yacute thorn yuml'.split(' ');
const ENT = Object.fromEntries(L1.map((n, i) => [n, 160 + i]));
Object.assign(ENT, { OElig: 338, oelig: 339, Scaron: 352, scaron: 353, Yuml: 376, fnof: 402, circ: 710, tilde: 732,
  ensp: 8194, emsp: 8195, thinsp: 8201, zwnj: 8204, zwj: 8205, lrm: 8206, rlm: 8207, ndash: 8211, mdash: 8212,
  lsquo: 8216, rsquo: 8217, sbquo: 8218, ldquo: 8220, rdquo: 8221, bdquo: 8222, dagger: 8224, Dagger: 8225,
  bull: 8226, hellip: 8230, permil: 8240, prime: 8242, Prime: 8243, lsaquo: 8249, rsaquo: 8250, euro: 8364,
  trade: 8482, larr: 8592, rarr: 8594, uarr: 8593, darr: 8595, hearts: 9829, minus: 8722 });
function fixEntities(s) {
  return s.replace(/&([A-Za-z][A-Za-z0-9]*);/g, (m, n) => (['amp', 'lt', 'gt', 'quot', 'apos'].includes(n) ? m : ENT[n] ? `&#${ENT[n]};` : m));
}

// ---------- typographie ----------
const NB = '\u00a0';
export function typo(s, lang) {
  const l = (lang || '').slice(0, 2);
  s = s.replace(/(\w)'(?=\w)/g, '$1’').replace(/'(?=\w)/g, '‘').replace(/'/g, '’');
  if (l === 'fr') {
    s = s.replace(/‘/g, '’');
    s = s.replace(/"\s*([^"]+?)\s*"/g, `«${NB}$1${NB}»`);
    s = s.replace(/«[ \u00a0\u202f]*/g, '«' + NB).replace(/[ \u00a0\u202f]*»/g, NB + '»');
    s = s.replace(/[ \u202f]+([;!?])/g, NB + '$1').replace(/([^\s\u00a0\d:/])([;!?])(?=\s|$|»)/g, '$1' + NB + '$2');
    s = s.replace(/ +:(?=\s|$)/g, NB + ':');
    s = s.replace(/^—\s?/, '—' + NB);
  } else if (l === 'de') {
    s = s.replace(/"\s*([^"]+?)\s*"/g, '„$1“');
  } else if (!['ja', 'zh', 'ko', 'ar', 'he'].includes(l)) {
    s = s.replace(/"\s*([^"]+?)\s*"/g, '“$1”');
  }
  return s.replace(/\.\.\./g, '…');
}

// ---------- lecture ----------
export function createEnv({ DOMParser, XMLSerializer, JSZip }) { return { DOMParser, XMLSerializer, JSZip }; }

function parseXml(env, text, type = 'application/xml') {
  return new env.DOMParser().parseFromString(text, type);
}
function parseErr(doc) { return doc.getElementsByTagName('parsererror').length > 0 || !doc.documentElement; }
function parseXhtml(env, text) {
  let doc = parseXml(env, fixEntities(text), 'application/xhtml+xml');
  if (parseErr(doc)) {
    try {
      const h = parseXml(env, text, 'text/html');
      const s = new env.XMLSerializer().serializeToString(h);
      const d2 = parseXml(env, s, 'application/xhtml+xml');
      if (!parseErr(d2)) doc = d2;
    } catch (e) { /* on garde la version partielle */ }
  }
  return doc;
}
function serialize(env, doc, decl = true) {
  let s = new env.XMLSerializer().serializeToString(doc);
  if (decl && !s.startsWith('<?xml')) s = '<?xml version="1.0" encoding="utf-8"?>\n' + s;
  return s;
}

function isTrEl(el, docLang) {
  if (!el.getAttribute) return false;
  const l = el.getAttribute('lang');
  if (!l) return false;
  if (el.getAttribute('dir') === 'auto') return true;
  return docLang && l.slice(0, 2) !== docLang.slice(0, 2);
}

export async function openEpub(data, env) {
  const zip = await env.JSZip.loadAsync(data);
  const cont = zip.file('META-INF/container.xml');
  if (!cont) throw new Error('Ce fichier ne ressemble pas à un EPUB (container.xml manquant).');
  const cdoc = parseXml(env, await cont.async('string'));
  const rf = cdoc.getElementsByTagName('rootfile')[0];
  const opfPath = rf.getAttribute('full-path');
  const opfDir = dirname(opfPath);
  const opf = parseXml(env, await zip.file(opfPath).async('string'));
  const manifest = new Map();
  for (const it of Array.from(opf.getElementsByTagName('item'))) {
    manifest.set(it.getAttribute('id'), {
      id: it.getAttribute('id'), href: it.getAttribute('href'), path: resolvePath(opfDir, it.getAttribute('href')),
      type: it.getAttribute('media-type') || '', props: it.getAttribute('properties') || '', el: it,
    });
  }
  const spine = Array.from(opf.getElementsByTagName('itemref')).map((r) => r.getAttribute('idref'));
  const dc = (n) => { const e = opf.getElementsByTagNameNS(DCNS, n)[0] || opf.getElementsByTagName('dc:' + n)[0]; return e ? norm(e.textContent) : ''; };
  const version = opf.documentElement.getAttribute('version') || '2.0';
  const meta = { title: dc('title'), creator: dc('creator'), language: dc('language'), version };

  // détection d'un EPUB déjà bilingue (Ebook Translator) + échantillon pour l'aperçu
  let trCount = 0, trLang = '', units = 0;
  const sample = [];
  const htmlItems = [...manifest.values()].filter((m) => /x?html/.test(m.type));
  for (const id of spine) {
    const m = manifest.get(id);
    if (!m || !/x?html/.test(m.type) || !zip.file(m.path)) continue;
    const doc = parseXhtml(env, await zip.file(m.path).async('string'));
    const body = getBody(doc);
    if (!body) continue;
    for (const el of allEls(body)) {
      if (el.getAttribute('dir') === 'auto' && el.getAttribute('lang')) { trCount++; trLang = trLang || el.getAttribute('lang'); }
      if (lname(el) === 'p' && !hasBlockDesc(el) && /\p{L}/u.test(el.textContent)) {
        units++;
        if (sample.length < 14 && norm(el.textContent).length > 60 && !el.getAttribute('lang')) sample.push(norm(el.textContent));
      }
    }
  }
  return { zip, opfPath, opfDir, opf, manifest, spine, meta, env, htmlItems,
    bilingual: trCount > 20 ? { count: trCount, lang: trLang } : null, paragraphs: units, sample };
}

// ---------- traitement ----------
// opts = { action: 'translate'|'clean'|'restyle', target, source, output: 'target'|'source'|'bilingual',
//          order: 'tr-first'|'src-first', theme: id|'origin', layout: {...}, typography: bool }
// hooks = { translator, cache, onProgress, signal, fonts: async (file) => Uint8Array }
export async function processEpub(book, opts, hooks = {}) {
  const { env, zip, manifest, opfDir } = book;
  const progress = hooks.onProgress || (() => {});
  const docLang0 = book.meta.language || 'en';
  const outLang = opts.action === 'translate' ? (opts.output === 'source' ? docLang0 : opts.target)
    : opts.action === 'clean' ? (opts.output === 'source' ? docLang0 : (book.bilingual?.lang || opts.target)) : docLang0;
  const breakGlyph = opts.theme && THEMES[opts.theme] ? THEMES[opts.theme].breakGlyph : '* * *';

  // charge tous les documents XHTML
  const docs = [];
  for (const m of book.htmlItems) {
    const f = zip.file(m.path);
    if (!f) continue;
    const doc = parseXhtml(env, await f.async('string'));
    if (!getBody(doc)) continue;
    const hl = doc.documentElement.getAttribute('xml:lang') || doc.documentElement.getAttribute('lang') || docLang0;
    docs.push({ m, doc, lang: hl, nav: m.props.includes('nav') });
  }
  progress({ phase: 'prepare', done: 0, total: 1, message: `${docs.length} fichiers chargés` });

  // 1) séparateurs de scène
  for (const d of docs) markSceneBreaks(d.doc, breakGlyph);

  // 2) nettoyage d'un bilingue
  const dict = new Map();
  if (opts.action === 'clean') {
    for (const d of docs) cleanBilingual(d, opts, dict);
  }

  // 3) traduction
  let ncx = null, ncxPath = null;
  const ncxItem = [...manifest.values()].find((m) => m.type === 'application/x-dtbncx+xml');
  if (ncxItem && zip.file(ncxItem.path)) { ncxPath = ncxItem.path; ncx = parseXml(env, await zip.file(ncxPath).async('string')); }

  if (opts.action === 'translate') {
    const units = [];
    for (const d of docs) for (const u of collectUnits(d.doc)) units.push({ ...u, d });
    if (ncx) for (const t of Array.from(ncx.getElementsByTagName('text'))) if (/\p{L}/u.test(t.textContent)) units.push({ el: t, text: norm(t.textContent), ncx: true });
    const uniq = [...new Set(units.map((u) => u.text))];
    const map = await translateAll(uniq, opts, hooks);
    for (const u of units) {
      const tr = map.get(u.text);
      if (!tr) continue;
      if (u.ncx) { setText(u.el, opts.output === 'bilingual' ? `${tr} · ${u.text}` : tr); continue; }
      const inNav = ancestors(u.el).some((a) => lname(a) === 'nav');
      if (opts.output === 'bilingual' && !inNav) {
        const clone = u.el.cloneNode(true);
        for (const e of [clone, ...allEls(clone)]) if (e.removeAttribute) e.removeAttribute('id');
        applyText(clone, tr);
        clone.setAttribute('lang', opts.target);
        addClass(clone, 'rl-tr'); addClass(u.el, 'rl-src');
        if (opts.order === 'src-first') u.el.parentNode.insertBefore(clone, u.el.nextSibling);
        else u.el.parentNode.insertBefore(clone, u.el);
      } else {
        applyText(u.el, tr);
      }
    }
  }

  // nettoyage des libellés NCX d'un bilingue
  if (opts.action === 'clean' && ncx && opts.output !== 'bilingual') {
    for (const t of Array.from(ncx.getElementsByTagName('text'))) setText(t, splitBilingualLabel(norm(t.textContent), dict, opts.output));
  }

  // attributs laissés par Ebook Translator (dir="auto" est invalide en EPUB 2)
  for (const d of docs) for (const el of allEls(getBody(d.doc))) {
    if (el.getAttribute && el.getAttribute('dir') === 'auto') el.removeAttribute('dir');
    if (el.getAttribute && el.getAttribute('lang') && !el.getAttribute('xml:lang')) el.setAttribute('xml:lang', el.getAttribute('lang'));
  }

  for (const d of docs) wrapLooseText(d.doc);

  // 4) typographie + langue + thème
  const cssPath = opfDir + 'relieur/theme.css';
  const restyle = opts.theme && opts.theme !== 'origin';
  for (const d of docs) {
    const root = d.doc.documentElement;
    if (opts.action !== 'restyle' && opts.output !== 'bilingual') {
      root.setAttribute('lang', outLang);
      root.setAttribute('xml:lang', outLang);
    }
    if (opts.typography !== false && opts.action !== 'restyle') {
      for (const t of textNodes(getBody(d.doc), SKIP)) {
        const pl = ancestors(t).find((a) => a.getAttribute && a.getAttribute('lang'));
        const lang = pl ? pl.getAttribute('lang') : outLang;
        const v = typo(t.nodeValue, lang);
        if (v !== t.nodeValue) t.nodeValue = v;
      }
    }
    if (restyle && !isImagePage(d.doc)) applyTheme(d, cssPath);
  }

  // 5) documents devenus vides (titres anglais seuls d'un bilingue découpé)
  const removed = new Map();
  if (opts.action === 'clean') {
    const spineDocs = book.spine.map((id) => manifest.get(id)).filter(Boolean);
    for (let i = 0; i < spineDocs.length; i++) {
      const d = docs.find((x) => x.m === spineDocs[i]);
      if (!d || d.nav) continue;
      const b = getBody(d.doc);
      if (!norm(b.textContent) && !hasMedia(b)) {
        const next = spineDocs.slice(i + 1).find((m) => !removed.has(m.path));
        if (next) removed.set(d.m.path, next.path);
      }
    }
  }

  // 6) écriture
  const out = new env.JSZip();
  out.file('mimetype', 'application/epub+zip', { compression: 'STORE' });
  const written = new Set(['mimetype']);
  for (const d of docs) {
    if (removed.has(d.m.path)) continue;
    if (removed.size) redirectLinks(d, removed);
    out.file(d.m.path, serialize(env, d.doc), { compression: 'DEFLATE' });
    written.add(d.m.path);
  }
  if (ncx) {
    if (removed.size) {
      for (const c of Array.from(ncx.getElementsByTagName('content'))) {
        const src = c.getAttribute('src'); const p = resolvePath(dirname(ncxPath), src);
        if (removed.has(p)) c.setAttribute('src', relPath(ncxPath, removed.get(p)));
      }
    }
    out.file(ncxPath, serialize(env, ncx), { compression: 'DEFLATE' }); written.add(ncxPath);
  }
  // OPF
  const opf = book.opf;
  const mf = opf.getElementsByTagName('manifest')[0];
  for (const [p] of removed) {
    const it = [...manifest.values()].find((m) => m.path === p);
    if (it) {
      for (const r of Array.from(opf.getElementsByTagName('itemref'))) if (r.getAttribute('idref') === it.id) remove(r);
      for (const r of Array.from(opf.getElementsByTagName('reference'))) if (resolvePath(opfDir, r.getAttribute('href') || '') === p) r.setAttribute('href', relPath(book.opfPath, removed.get(p)));
      remove(it.el);
    }
  }
  if (restyle) {
    // un EPUB déjà passé par Relieur : on remplace l'ancien thème
    for (const m of manifest.values()) {
      if (m.href.startsWith('relieur/')) { remove(m.el); written.add(m.path); }
    }
    const css = buildCss(opts.theme, 'fonts/', opts.layout);
    out.file(cssPath, css, { compression: 'DEFLATE' }); written.add(cssPath);
    addManifest(opf, mf, 'relieur-css', 'relieur/theme.css', 'text/css');
    for (const [i, f] of fontFilesFor(opts.theme).entries()) {
      const bytes = await hooks.fonts(f);
      out.file(opfDir + 'relieur/fonts/' + f, bytes, { compression: 'DEFLATE' });
      written.add(opfDir + 'relieur/fonts/' + f);
      addManifest(opf, mf, 'relieur-font-' + i, 'relieur/fonts/' + f, book.meta.version.startsWith('3') ? 'font/ttf' : 'application/x-font-truetype');
    }
  }
  if (opts.action !== 'restyle' && opts.output !== 'bilingual') {
    const l = opf.getElementsByTagNameNS(DCNS, 'language')[0] || opf.getElementsByTagName('dc:language')[0];
    if (l) setText(l, outLang);
  }
  const mod = opf.getElementsByTagName('meta');
  for (const m of Array.from(mod)) if (m.getAttribute('property') === 'dcterms:modified') setText(m, new Date().toISOString().replace(/\.\d+Z$/, 'Z'));
  out.file(book.opfPath, serialize(env, opf), { compression: 'DEFLATE' }); written.add(book.opfPath);
  for (const name of Object.keys(zip.files)) {
    const f = zip.files[name];
    if (f.dir || written.has(name) || removed.has(name)) continue;
    if (name === 'META-INF/calibre_bookmarks.txt') continue;
    out.file(name, await f.async('uint8array'), { compression: /\.(jpe?g|png|gif|webp|mp3|mp4)$/i.test(name) ? 'STORE' : 'DEFLATE' });
  }
  progress({ phase: 'zip', done: 1, total: 1, message: 'Compression…' });
  return out.generateAsync({ type: 'uint8array', mimeType: 'application/epub+zip' });
}

// <blockquote>texte</blockquote> est invalide en XHTML 1.1 : on regroupe le texte libre dans des <p>
function wrapLooseText(doc) {
  for (const bq of allEls(getBody(doc))) {
    if (lname(bq) !== 'blockquote') continue;
    let run = [];
    const flush = (before) => {
      if (run.some((n) => (n.nodeType === 3 ? norm(n.nodeValue) : true))) {
        const p = mk(doc, 'p');
        bq.insertBefore(p, before);
        for (const n of run) p.appendChild(n);
      }
      run = [];
    };
    for (const c of Array.from(bq.childNodes)) {
      if (c.nodeType === 1 && BLOCK_ALL.has(lname(c))) flush(c);
      else if (c.nodeType === 3 || c.nodeType === 1) run.push(c);
    }
    flush(null);
  }
}

function addManifest(opf, mf, id, href, type) {
  const it = opf.createElementNS(OPFNS, 'item');
  it.setAttribute('id', id); it.setAttribute('href', href); it.setAttribute('media-type', type);
  mf.appendChild(it);
}

function isImagePage(doc) {
  const b = getBody(doc);
  return !norm(b.textContent) && hasMedia(b);
}

function applyTheme(d, cssPath) {
  const doc = d.doc;
  let head = getHead(doc);
  if (!head) { head = mk(doc, 'head'); doc.documentElement.insertBefore(head, doc.documentElement.firstChild); }
  for (const el of allEls(head)) {
    const n = lname(el);
    if (n === 'style' || (n === 'link' && /stylesheet/i.test(el.getAttribute('rel') || ''))) remove(el);
  }
  for (const el of allEls(getBody(doc))) if (el.removeAttribute && el.getAttribute('style') && !['img', 'svg', 'image'].includes(lname(el))) el.removeAttribute('style');
  const link = mk(doc, 'link');
  link.setAttribute('rel', 'stylesheet'); link.setAttribute('type', 'text/css');
  link.setAttribute('href', relPath(d.m.path, cssPath));
  head.appendChild(link);
}

function redirectLinks(d, removed) {
  for (const a of allEls(getBody(d.doc))) {
    const href = a.getAttribute && a.getAttribute('href');
    if (!href || /^[a-z]+:/i.test(href) || href.startsWith('#')) continue;
    const p = resolvePath(dirname(d.m.path), href);
    if (removed.has(p)) a.setAttribute('href', relPath(d.m.path, removed.get(p)));
  }
}

// séparateurs de scène : lignes « * * * », paragraphes vides de classe « break », ou reprise avec petites capitales
function markSceneBreaks(doc, glyph) {
  const body = getBody(doc);
  for (const el of allEls(body)) {
    if (lname(el) !== 'p' || hasMedia(el)) continue;
    const t = norm(el.textContent), cls = el.getAttribute('class') || '';
    const isGlyphLine = t.length > 0 && t.length <= 15 && /^[*•·#~—–\-_⁂◆◇◊❖§/\s]+$/.test(t);
    const isEmptyBreak = !t && !/page/i.test(cls) && /break|sep|orn|scene|space|star|aster/i.test(cls);
    if (isGlyphLine || isEmptyBreak) {
      setText(el, glyph); el.setAttribute('class', 'rl-break');
      continue;
    }
    // reprise de scène : paragraphe « flush » qui commence par des petites capitales, après un autre paragraphe
    const first = kids(el)[0];
    const startsWithEl = first && (!el.firstChild || el.firstChild === first || (el.firstChild.nodeType === 3 && !norm(el.firstChild.nodeValue) && el.firstChild.nextSibling === first));
    if (startsWithEl && /flush|noindent|no-indent|first|nind/i.test(cls) &&
        /sans|smallcap|small-caps|smcp|scap|caps|lead|dropcap|initial/i.test(first.getAttribute('class') || '')) {
      const prev = prevEl(el);
      if (prev && lname(prev) === 'p' && !(prev.getAttribute('class') || '').includes('rl-break')) {
        const br = mk(doc, 'p'); br.setAttribute('class', 'rl-break');
        br.appendChild(doc.createTextNode(glyph));
        el.parentNode.insertBefore(br, el);
      }
    }
  }
}

// unités à traduire : blocs feuilles contenant des lettres
function collectUnits(doc) {
  const out = [];
  for (const el of allEls(getBody(doc))) {
    const n = lname(el);
    if (!LEAF.has(n)) continue;
    if ((el.getAttribute('class') || '').includes('rl-break')) continue;
    if (hasBlockDesc(el) || hasMedia(el)) continue;
    if (ancestors(el).some((a) => SKIP.has(lname(a)))) continue;
    const t = norm(el.textContent);
    if (!/\p{L}/u.test(t)) continue;
    out.push({ el, text: t });
  }
  return out;
}

function applyText(el, tr) {
  let target = el;
  for (;;) {
    const k = kids(target);
    const loose = Array.from(target.childNodes).some((c) => c.nodeType === 3 && norm(c.nodeValue));
    if (k.length === 1 && !loose && WRAPPERS.has(lname(k[0]))) target = k[0]; else break;
  }
  setText(target, tr);
}

// nettoyage d'un EPUB produit par Ebook Translator
function cleanBilingual(d, opts, dict) {
  const body = getBody(d.doc);
  const lang = d.lang;
  // a) traductions en ligne : TEXTE<br/><span lang>TRAD</span><br/>…
  const parents = new Set();
  for (const el of allEls(body)) if (lname(el) === 'span' && isTrEl(el, lang) && el.parentNode && !isTrEl(el.parentNode, lang)) parents.add(el.parentNode);
  for (const p of parents) {
    const nodes = Array.from(p.childNodes);
    const origText = norm(nodes.filter((c) => !(c.nodeType === 1 && (isTrEl(c, lang) || BLOCK_ALL.has(lname(c))))).map((c) => c.textContent).join(' '));
    const trText = norm(nodes.filter((c) => c.nodeType === 1 && isTrEl(c, lang)).map((c) => c.textContent).join(' '));
    if (origText && trText) dict.set(origText, trText);
    if (opts.output === 'target') {
      for (const c of nodes) {
        if (c.nodeType === 3) { if (norm(c.nodeValue)) p.removeChild(c); continue; }
        if (c.nodeType !== 1) continue;
        const n = lname(c);
        if (isTrEl(c, lang) || n === 'br' || BLOCK_ALL.has(n)) continue;
        if (allEls(c).some((x) => isTrEl(x, lang))) continue;
        p.removeChild(c);
      }
      // on retire le <br/> qui précède chaque traduction et les <br/> de tête
      for (const c of Array.from(p.childNodes)) {
        if (c.nodeType === 1 && isTrEl(c, lang)) {
          let b = c.previousSibling; while (b && b.nodeType === 3 && !norm(b.nodeValue)) b = b.previousSibling;
          if (b && b.nodeType === 1 && lname(b) === 'br') p.removeChild(b);
          while (c.firstChild) p.insertBefore(c.firstChild, c);
          p.removeChild(c);
        }
      }
      let f = p.firstChild;
      while (f && ((f.nodeType === 3 && !norm(f.nodeValue)) || (f.nodeType === 1 && lname(f) === 'br'))) { const nx = f.nextSibling; p.removeChild(f); f = nx; }
      let l = p.lastChild;
      while (l && ((l.nodeType === 3 && !norm(l.nodeValue)) || (l.nodeType === 1 && lname(l) === 'br'))) { const pv = l.previousSibling; p.removeChild(l); l = pv; }
      for (const t of textNodes(p)) t.nodeValue = t.nodeValue.replace(/^\s+/, (m) => (t.previousSibling ? ' ' : ''));
    } else if (opts.output === 'source') {
      for (const c of Array.from(p.childNodes)) {
        if (c.nodeType === 1 && isTrEl(c, lang)) {
          let b = c.previousSibling; while (b && b.nodeType === 3 && !norm(b.nodeValue)) b = b.previousSibling;
          if (b && b.nodeType === 1 && lname(b) === 'br') p.removeChild(b);
          p.removeChild(c);
        }
      }
      let l = p.lastChild;
      while (l && ((l.nodeType === 3 && !norm(l.nodeValue)) || (l.nodeType === 1 && lname(l) === 'br'))) { const pv = l.previousSibling; p.removeChild(l); l = pv; }
    } else {
      for (const c of Array.from(p.childNodes)) if (c.nodeType === 1 && isTrEl(c, lang)) addClass(c, 'rl-tr-inline');
    }
  }
  // b) traductions en bloc : <p>original</p><p lang="fr">traduction</p>
  let trBlocks = 0;
  for (const el of allEls(body)) {
    if (!PAIR_BLOCKS.has(lname(el)) || !isTrEl(el, lang) || !el.parentNode) continue;
    trBlocks++;
    const prev = prevEl(el);
    if (!prev || isTrEl(prev, lang) || !PAIR_BLOCKS.has(lname(prev))) continue;
    if ((prev.getAttribute('class') || '').includes('rl-break')) continue;
    dict.set(norm(prev.textContent), norm(el.textContent));
    if (opts.output === 'target') remove(prev);
    else if (opts.output === 'source') remove(el);
    else {
      addClass(el, 'rl-tr'); addClass(prev, 'rl-src');
      if (opts.order !== 'src-first') prev.parentNode.insertBefore(el, prev);
    }
  }
  // c) fichier sans aucune traduction (titre anglais isolé par le découpage) : on retire ses titres
  if (opts.output === 'target' && trBlocks === 0 && parents.size === 0 && !d.nav) {
    const text = norm(body.textContent);
    const heads = allEls(body).filter((e) => /^h[1-6]$/.test(lname(e)));
    if (text && text.length < 200 && heads.length && norm(heads.map((h) => h.textContent).join(' ')) === text) heads.forEach(remove);
  }
}

function splitBilingualLabel(label, dict, output) {
  const pick = (o, t) => (output === 'source' ? o : t);
  for (const [o, t] of dict) if (label === `${o} ${t}`) return pick(o, t);
  const w = label.split(' ');
  if (w.length < 2) return label;
  if (w.length % 2 === 0) {
    const a = w.slice(0, w.length / 2).join(' '), b = w.slice(w.length / 2).join(' ');
    if (a === b) return a;
  }
  for (const [o, t] of dict) if (label.startsWith(o + ' ')) return pick(o, label.slice(o.length + 1));
  const values = new Set([...dict.values()].map((v) => v.toLowerCase()));
  for (let k = 1; k < w.length; k++) {
    const r = w.slice(k).join(' ');
    if (values.has(r.toLowerCase())) return pick(w.slice(0, k).join(' '), r);
  }
  // repli : coupure la plus proche du milieu devant un mot qui commence par une majuscule
  let best = -1;
  for (let k = 1; k < w.length; k++) {
    if (/^\p{Lu}/u.test(w[k]) && (best < 0 || Math.abs(k - w.length / 2) < Math.abs(best - w.length / 2))) best = k;
  }
  if (best > 0) return pick(w.slice(0, best).join(' '), w.slice(best).join(' '));
  return label;
}

// ---------- traduction par lots, avec cache et reprise ----------
export function splitLong(text, max) {
  if (text.length <= max) return [text];
  const parts = text.match(/[^.!?…]+[.!?…]+["»”’)]*\s*|[^.!?…]+$/g) || [text];
  const chunks = []; let cur = '';
  for (const s of parts) {
    if ((cur + s).length > max && cur) { chunks.push(cur.trim()); cur = ''; }
    if (s.length > max) { for (let i = 0; i < s.length; i += max) chunks.push(s.slice(i, i + max)); continue; }
    cur += s;
  }
  if (cur.trim()) chunks.push(cur.trim());
  return chunks;
}

async function translateAll(texts, opts, hooks) {
  const tr = hooks.translator;
  const cache = hooks.cache;
  const progress = hooks.onProgress || (() => {});
  const result = new Map();
  const key = (t) => `${tr.id}|${opts.source || 'auto'}|${opts.target}|${t}`;
  const todo = [];
  for (const t of texts) {
    const c = cache ? await cache.get(key(t)) : null;
    if (c) result.set(t, c); else todo.push(t);
  }
  const total = texts.length;
  let done = total - todo.length;
  progress({ phase: 'translate', done, total, message: done ? `${done} paragraphes repris du cache` : 'Traduction…' });

  // éclate les très longs paragraphes, regroupe les autres en lots
  const pieces = [];
  for (const t of todo) {
    const ch = splitLong(t, tr.maxChars);
    pieces.push({ t, ch });
  }
  const batches = [];
  let cur = [], len = 0;
  const flush = () => { if (cur.length) batches.push(cur); cur = []; len = 0; };
  for (const p of pieces) {
    if (p.ch.length > 1) { flush(); p.ch.forEach((c, i) => batches.push([{ p, i, c }])); continue; }
    if (cur.length >= tr.maxItems || len + p.t.length > tr.maxChars) flush();
    cur.push({ p, i: 0, c: p.t }); len += p.t.length + 1;
  }
  flush();

  const partial = new Map();
  let idx = 0, errors = 0;
  const started = Date.now();
  async function worker() {
    while (idx < batches.length) {
      if (hooks.signal && hooks.signal.aborted) throw new Error('Annulé');
      const b = batches[idx++];
      let out;
      for (let attempt = 0; ; attempt++) {
        try { out = await tr.translateBatch(b.map((x) => x.c), opts); break; }
        catch (e) {
          if (hooks.signal && hooks.signal.aborted) throw new Error('Annulé');
          if (attempt >= 4) throw e;
          errors++;
          progress({ phase: 'translate', done, total, message: `Erreur (${e.message || e}), nouvel essai…` });
          await new Promise((r) => setTimeout(r, 1500 * 2 ** attempt));
        }
      }
      for (let k = 0; k < b.length; k++) {
        const { p, i } = b[k];
        if (!partial.has(p.t)) partial.set(p.t, new Array(p.ch.length));
        partial.get(p.t)[i] = out[k];
        const arr = partial.get(p.t);
        if (arr.every((x) => x != null)) {
          const val = arr.join(' ').trim() || p.t;
          result.set(p.t, val);
          if (cache) await cache.set(key(p.t), val);
          done++;
        }
      }
      const el = (Date.now() - started) / 1000;
      const rate = (done - (total - todo.length)) / Math.max(el, 1);
      const eta = rate > 0 ? Math.round((total - done) / rate) : null;
      progress({ phase: 'translate', done, total, eta, message: 'Traduction…' });
    }
  }
  await Promise.all(Array.from({ length: Math.max(1, tr.concurrency || 1) }, worker));
  return result;
}

// échantillon pour l'aperçu
export function previewHtml(themeId, layout, fontBase, paragraphs, opts = {}) {
  const css = themeId === 'origin' ? 'body{font-family:Georgia,serif;line-height:1.5} p{margin:0 0 .6em}' : buildCss(themeId, fontBase, layout);
  const glyph = THEMES[themeId]?.breakGlyph || '* * *';
  const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
  let body = `<h2>${esc(opts.chapter || 'Chapitre premier')}</h2>`;
  paragraphs.forEach((p, i) => {
    if (i === 4) body += `<p class="rl-break">${glyph}</p>`;
    if (opts.bilingual) {
      const a = `<p class="rl-tr">${esc(p.tr || p)}</p>`, b = `<p class="rl-src">${esc(p.src || p)}</p>`;
      body += opts.order === 'src-first' ? b + a : a + b;
    } else body += `<p>${esc(p.tr || p)}</p>`;
  });
  return `<!DOCTYPE html><html lang="fr"><head><meta charset="utf-8"><style>${css}</style></head><body>${body}</body></html>`;
}

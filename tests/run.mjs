import { DOMParser, XMLSerializer } from '@xmldom/xmldom';
import JSZip from 'jszip';
import fs from 'fs';
import { createEnv, openEpub, processEpub } from '../src/core/epub.js';
const env = createEnv({ DOMParser: class { parseFromString(s, t) { return new DOMParser({ onError: () => {} }).parseFromString(s, t === 'text/html' ? 'text/html' : 'application/xhtml+xml'); } }, XMLSerializer, JSZip });
const [,, input, output, action, outMode, theme, fake] = process.argv;
const book = await openEpub(fs.readFileSync(input), env);
console.log('meta', book.meta, 'bilingual', book.bilingual, 'paras', book.paragraphs);
const fakeTr = { id: 'fake', maxChars: 1800, maxItems: 12, concurrency: 2, translateBatch: async (t) => t.map((x) => 'ᶠʳ ' + x) };
const bytes = await processEpub(book, { action, target: 'fr', output: outMode, order: 'tr-first', theme, layout: {}, typography: true }, {
  translator: fakeTr, onProgress: (p) => { if (p.phase !== 'translate' || p.done === p.total) console.log(p.phase, p.done, '/', p.total, p.message); },
  fonts: async (f) => fs.readFileSync(new URL('../src/fonts/' + f, import.meta.url)),
});
fs.writeFileSync(output, bytes);
console.log('wrote', output, bytes.length);

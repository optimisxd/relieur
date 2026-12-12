import { googleTranslator, ollamaTranslator, normalizeOllamaUrl } from '../src/core/translate.js';
// Google mock: echoes upper-case, segments per sentence, preserves \n
const g = googleTranslator(async ({ body }) => {
  const q = decodeURIComponent(body.slice(2));
  const segs = q.split(/(?<=\n)/).map((s) => [s.toUpperCase(), s]);
  return { status: 200, body: JSON.stringify([segs, null, 'en']) };
}, { target: 'fr' });
console.log(await g.translateBatch(['hello world.', 'second line', 'third']));
// Ollama mock with think rejection first, then JSON
let calls = 0;
const o = ollamaTranslator(async ({ url, body }) => {
  calls++; const b = JSON.parse(body);
  if ('think' in b) return { status: 400, body: '{"error":"think value not supported"}' };
  if (b.format) { const arr = JSON.parse(b.messages[1].content.split('\n\n').slice(1).join('\n\n')); return { status: 200, body: JSON.stringify({ message: { content: JSON.stringify({ translations: arr.map((x) => 'FR:' + x) }) } }) }; }
  return { status: 200, body: JSON.stringify({ message: { content: '<think>x</think>"FR single"' } }) };
}, { baseUrl: '192.168.1.20', model: 'qwen', target: 'fr' });
console.log(await o.translateBatch(['a', 'b', 'c']), await o.translateBatch(['solo']), 'calls', calls);
console.log(normalizeOllamaUrl('192.168.1.20'), normalizeOllamaUrl('http://pc.local:11434/'), normalizeOllamaUrl(''));

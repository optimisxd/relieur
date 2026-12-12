import sys, base64, json
from playwright.sync_api import sync_playwright
MOCK = r"""
window.__saved = null;
window.__TAURI__ = { core: { invoke: async (cmd, args, opts) => {
  if (cmd === 'http_request') {
    const q = decodeURIComponent(args.body.slice(2)).split('\n');
    const segs = q.map((s, i) => ['[FR] ' + s + (i < q.length - 1 ? '\n' : ''), s]);
    await new Promise(r => setTimeout(r, 30));
    return { status: 200, body: JSON.stringify([segs]) };
  }
  if (cmd === 'plugin:dialog|save') return '/tmp/out.epub';
  if (cmd === 'save_bytes') { let s=''; const b=args; for (let i=0;i<b.length;i++) s+=String.fromCharCode(b[i]); window.__saved = btoa(s); window.__savedPath = decodeURIComponent(opts.headers['x-path']); return null; }
  throw new Error('unknown ' + cmd);
}}};
"""
epub, shot, action = sys.argv[1], sys.argv[2], sys.argv[3]
with sync_playwright() as p:
    b = p.chromium.launch()
    pg = b.new_page(viewport={'width': 1280, 'height': 860})
    errs = []
    pg.on('pageerror', lambda e: errs.append(str(e)))
    pg.on('console', lambda m: m.type == 'error' and errs.append(m.text))
    pg.add_init_script(MOCK)
    pg.goto('http://localhost:8765/index.html')
    pg.wait_for_timeout(500)
    pg.set_input_files('#file', epub)
    pg.wait_for_timeout(800)
    pg.click(f'#action button[data-v="{action}"]')
    if len(sys.argv) > 4:
        for sel in sys.argv[4:]: pg.click(sel)
    pg.wait_for_timeout(300)
    pg.screenshot(path=shot.replace('.png', '-before.png'))
    pg.click('#go')
    pg.wait_for_selector('#done:not(.hidden), #err:not(.hidden)', timeout=120000)
    pg.click('#save') if pg.is_visible('#save') else None
    pg.wait_for_timeout(500)
    pg.screenshot(path=shot)
    data = pg.evaluate('window.__saved')
    if data: open('/home/claude/tout/ui-out.epub', 'wb').write(base64.b64decode(data))
    print('err box:', pg.inner_text('#err') if pg.is_visible('#err') else '-', '| done:', pg.inner_text('#d-msg') if pg.is_visible('#d-msg') else '-', '| path', pg.evaluate('window.__savedPath'))
    print('js errors:', errs)
    b.close()

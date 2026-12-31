"""Opens the interface in a browser with a stand-in for the Mac app, against a real local engine."""
import base64, json, os, pathlib, shlex, subprocess, sys, tempfile
from playwright.sync_api import sync_playwright
sys.path.insert(0, str(pathlib.Path(__file__).parent))
from page import page as build
SAMPLES = pathlib.Path(__file__).parent / 'samples'

# The real folder index, built from mac/FileIndex.swift by scripts/test.sh
INDEX = shlex.split(os.environ.get('HOMEBODY_INDEX', str(pathlib.Path(__file__).parent.parent / 'build/index-test')))

class Mac:
    """What the Swift side does, in Python"""
    def __init__(self, db=None):
        self.chats, self.settings, self.calls = {}, None, []
        self.next_folder, self.done, self.of = None, 0, 0
        self.brains = ['quick', 'careful']
        self.index = subprocess.Popen([*INDEX, '--serve', str(db)], stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True) if db else None
    def ask_index(self, **r):
        if not self.index: return {'list': [], 'read': 0} if r['op'] == 'folders' else []
        self.index.stdin.write(json.dumps(r) + '\n'); self.index.stdin.flush(); out = json.loads(self.index.stdout.readline())['out']
        if isinstance(out, dict) and 'error' in out: raise Exception(out['error'])
        return out
    def pages(self, path):
        text = subprocess.run(['pdftotext', '-layout', path, '-'], capture_output=True, text=True).stdout
        return [{'at': f'page {i + 1}', 'text': t} for i, t in enumerate(text.split('\f')[:-1])]
    def __call__(self, raw):
        m = json.loads(raw); op = m['op']; self.calls.append(m)
        if op == 'save': self.chats[m['id']] = m['json']; return True
        if op == 'load': return self.chats[m['id']]
        if op == 'delete': self.chats.pop(m['id'], None); return True
        if op == 'list': return json.dumps([{k: json.loads(c)[k] for k in ('id', 'title', 'at')} for c in self.chats.values()])
        if op == 'search': return [i for i, c in self.chats.items() if m['text'].lower() in c.lower()]
        if op == 'settings': self.settings = json.loads(m['json']); return True
        if op == 'info': return {'model': 'Qwen3.5 4B', 'brain': (self.settings or {}).get('brain', 'quick'), 'brains': self.brains, 'lowPower': False, 'login': False, 'voices': [{'id': 'en-IN', 'name': 'English (India)'}, {'id': 'hi-IN', 'name': 'Hindi (India)'}]}
        if op == 'shortcut': return m['keys'] != 'cmd+shift+space'
        if op == 'read' and 'id' in m: return self.pages(self.ask_index(op='path', id=m['id']))
        if op == 'read':
            with tempfile.NamedTemporaryFile(suffix='.' + m['kind']) as f:
                f.write(base64.b64decode(m['data'])); f.flush()
                return self.pages(f.name)
        if op == 'ocr': return 'Boarding pass Mumbai to Toronto seat 14C' if 'id' in m else ''
        if op == 'folder-add': self.ask_index(op=op, path=str(self.next_folder))
        if op == 'folder-remove': self.ask_index(op=op, id=m['id'])
        if op in ('folders', 'folder-add', 'folder-remove', 'update-folders'): return {**self.ask_index(op='folders'), 'done': self.done, 'of': self.of}
        if op == 'scan':
            todo = self.ask_index(op=op, images=bool((self.settings or {}).get('images'))); self.of = self.done + len(todo); return todo
        if op == 'bytes': return base64.b64encode(pathlib.Path(self.ask_index(op='path', id=m['id'])).read_bytes()).decode()
        if op in ('index', 'index-skip'): self.done += 1; return self.ask_index(**m)
        if op == 'look-done': self.done = self.of = 0; return True
        if op in ('find', 'files-with-all', 'skipped'): return self.ask_index(**m)
        if op in ('open-file', 'reveal'): return self.ask_index(op='path', id=m['id'])
        return True
    def ops(self, op): return [c for c in self.calls if c['op'] == op]

def session(p, port, key='testkey', mode='main', size=(1080, 760), context=8192, look='night', mac=None, dpr=1, **boot):
    mac = mac or Mac()
    b = p.chromium.launch(channel='chrome', args=['--no-sandbox'])
    c = b.new_context(viewport={'width': size[0], 'height': size[1]}, device_scale_factor=dpr, color_scheme='dark')
    pg = c.new_page()
    pg.errors = []
    pg.on('pageerror', lambda e: pg.errors.append(str(e)))
    pg.on('console', lambda m: pg.errors.append(m.text) if m.type == 'error' else None)
    pg.expose_function('__mac', mac)
    # Like Librarian.swift: "update-folders" starts the reading page, and waits for it a little
    pg.add_init_script('''const line = new BroadcastChannel('look');
        line.addEventListener('message', (e) => { if (e.data === 'done') window.HB?.library?.({ done: 0, of: 0 }); });
        const look = (wait) => new Promise((ok) => { const t = setTimeout(ok, wait * 1000); line.addEventListener('message', (e) => { if (e.data === 'done') { clearTimeout(t); ok(); } }); line.postMessage('look'); });
        window.webkit = { messageHandlers: { mac: { postMessage: async (m) => {
          if (m.op === 'update-folders' && window.__reader) await look(m.wait);
          const r = await window.__mac(JSON.stringify(m)); if (m.op.startsWith('folder-') && window.__reader) line.postMessage('look'); return r; } } } };''')
    boot = {'port': port, 'key': key, 'mode': mode, 'name': 'Ashir', 'context': context, 'settings': {'look': look}, **boot}
    pg.route(f'http://127.0.0.1:{port}/', lambda r: r.fulfill(content_type='text/html', body=build(boot)))
    if mac.index:
        pg.add_init_script('window.__reader = true')
        reader = c.new_page(); reader.on('pageerror', lambda e: pg.errors.append('reader: ' + str(e))); reader.expose_function('__mac', mac)
        code = '\n'.join((pathlib.Path(__file__).parent.parent / 'web' / n).read_text() for n in ('read.js', 'reader.js'))
        reader.route('**/reader', lambda r: r.fulfill(content_type='text/html', body=f"""<!DOCTYPE html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'"><script>
            const line = new BroadcastChannel('look'); window.webkit = {{ messageHandlers: {{ mac: {{ postMessage: async (m) => {{ const r = await window.__mac(JSON.stringify(m)); if (m.op === 'look-done') line.postMessage('done'); return r; }} }} }} }};
            {code}
            line.onmessage = (e) => {{ if (e.data === 'look') HB.look(); }};</script>"""))
        reader.goto(f'http://127.0.0.1:{port}/reader')
    pg.goto(f'http://127.0.0.1:{port}/')
    return pg, mac, b
def idle(pg, ms=240000): pg.wait_for_selector('.send[aria-label=Send]', timeout=ms, state='attached')

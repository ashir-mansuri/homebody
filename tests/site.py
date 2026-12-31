"""Serves the web app like GitHub Pages does (no special headers), and hands out a small real AI in place of the download."""
import http.server, json, os, pathlib, re, ssl, subprocess, tempfile, threading
ROOT = pathlib.Path(__file__).resolve().parent.parent
MODEL = pathlib.Path(os.environ.get('HOMEBODY_TEST_MODEL', ROOT / 'build/test-model.gguf'))

class Pages(http.server.SimpleHTTPRequestHandler):
    extensions_map = {**http.server.SimpleHTTPRequestHandler.extensions_map, '.wasm': 'application/wasm', '.mjs': 'text/javascript', '.webmanifest': 'application/manifest+json'}
    down = False
    def log_message(self, *a): pass
    def __init__(self, *a, **k): super().__init__(*a, directory=str(ROOT), **k)
    def do_GET(self):
        if Pages.down: self.close_connection = True; return
        if not self.path.startswith('/homebody/'): return self.send_error(404)
        self.path = self.path[len('/homebody'):]; super().do_GET()

class Hub(http.server.BaseHTTPRequestHandler):
    """Hugging Face, as far as the engine can tell: big files, in parts, readable from other websites"""
    asked, slow = [], 0
    def log_message(self, *a): pass
    def end_headers(self):
        for k, v in {'Access-Control-Allow-Origin': '*', 'Access-Control-Expose-Headers': '*', 'Access-Control-Allow-Headers': '*', 'Accept-Ranges': 'bytes', 'ETag': '"one"'}.items(): self.send_header(k, v)
        super().end_headers()
    def do_OPTIONS(self): self.send_response(204); self.end_headers()
    def do_HEAD(self): self.send_response(200); self.send_header('Content-Length', str(MODEL.stat().st_size)); self.end_headers()
    def do_GET(self):
        size = MODEL.stat().st_size; r = re.match(r'bytes=(\d+)-(\d*)', self.headers.get('Range', '')); Hub.asked.append(self.headers.get('Range'))
        a, b = (int(r[1]), min(int(r[2]) if r[2] else size - 1, size - 1)) if r else (0, size - 1)
        self.send_response(206 if r else 200); self.send_header('Content-Length', str(b - a + 1))
        if r: self.send_header('Content-Range', f'bytes {a}-{b}/{size}')
        self.end_headers()
        with open(MODEL, 'rb') as f:
            f.seek(a); left = b - a + 1
            try:
                while left > 0:
                    d = f.read(min(1 << 20, left)); left -= len(d); self.wfile.write(d)
                    if Hub.slow and a > 0: threading.Event().wait(Hub.slow)
            except (BrokenPipeError, ConnectionResetError): pass

class Cloud(http.server.BaseHTTPRequestHandler):
    """Google Gemini and Groq, as far as the web app can tell"""
    asked, used_up, down = [], set(), False
    protocol_version = 'HTTP/1.1'
    def log_message(self, *a): pass
    def send(self, status, body, kind='application/json'):
        body = body.encode(); self.send_response(status); self.send_header('Content-Type', kind); self.send_header('Content-Length', str(len(body))); self.send_header('Access-Control-Allow-Origin', self.headers.get('Origin', '')); self.end_headers(); self.wfile.write(body)
    def do_OPTIONS(self):
        wanted = set(self.headers.get('Access-Control-Request-Headers', '').lower().split(','))
        self.send_response(200 if wanted <= {'authorization', 'content-type'} else 403); self.send_header('Content-Length', '0')
        for k in ('Origin', 'Headers', 'Methods'): self.send_header(f'Access-Control-Allow-{k}', {'Origin': self.headers.get('Origin', ''), 'Headers': 'authorization, content-type', 'Methods': 'GET, POST'}[k])
        self.end_headers()
    def good(self):
        if self.headers.get('Authorization') == 'Bearer ' + 'k' * 39: return True
        self.send(400, json.dumps([{'error': {'code': 400, 'message': 'API key not valid. Please pass a valid API key.'}}]))
    def do_GET(self):
        if self.good(): self.send(200, json.dumps({'data': [{'id': i} for i in (['openai/gpt-oss-20b', 'openai/gpt-oss-120b', 'whisper-large-v3'] if 'groq' in self.headers['Host'] else ['models/gemini-3.8-flash', 'models/gemini-3.6-flash', 'models/gemini-3.8-flash-tts', 'models/gemini-3.5-flash-lite', 'models/gemini-3.1-flash-lite', 'models/gemini-4-argon'])]}))
    def do_POST(self):
        body = json.loads(self.rfile.read(int(self.headers['Content-Length'])))
        if not self.good(): return
        Cloud.asked.append({**body, 'host': self.headers['Host']})
        if body['model'] in Cloud.used_up: return self.send(429, json.dumps([{'error': {'code': 429, 'message': 'You exceeded your current quota. Quota exceeded for metric: generate_content_free_tier_requests, limit: 20, quotaId: GenerateRequestsPerDayPerProjectPerModel-FreeTier'}}]))
        words = ['Tea ', 'is a ', 'warm drink. ', 'ચા ', 'સરસ છે.']
        self.send(200, ''.join(f'data: {json.dumps({"choices": [{"index": 0, "delta": {"content": w}, "finish_reason": None}]}, ensure_ascii=False)}\n\n' for w in words) + 'data: ' + json.dumps({'choices': [{'index': 0, 'delta': {}, 'finish_reason': 'stop'}]}) + '\n\ndata: [DONE]\n\n', 'text/event-stream')

def serve(handler, name=None):
    s = http.server.ThreadingHTTPServer(('127.0.0.1', 0), handler); s.daemon_threads = True; s.handle_error = lambda *a: None  # a browser that hangs up is not an error
    if name:
        d = tempfile.mkdtemp()
        subprocess.run(['openssl', 'req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', f'{d}/k', '-out', f'{d}/c', '-days', '2', '-subj', f'/CN={name}'], check=True, capture_output=True)
        c = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER); c.load_cert_chain(f'{d}/c', f'{d}/k'); s.socket = c.wrap_socket(s.socket, server_side=True)
    threading.Thread(target=s.serve_forever, daemon=True).start(); return s

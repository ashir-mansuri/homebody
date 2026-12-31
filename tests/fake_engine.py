"""A stand-in for the AI engine that answers from a script and remembers what it was sent."""
import json, threading, time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

class FakeEngine:
    def __init__(self):
        self.requests, self.health, self.sleeping, self.pace, self.reply = [], 200, False, 0.004, None
        me = self
        class H(BaseHTTPRequestHandler):
            protocol_version = 'HTTP/1.1'
            def log_message(self, *a): pass
            def out(self, code, body):
                b = json.dumps(body).encode(); self.send_response(code); self.send_header('Content-Type', 'application/json'); self.send_header('Content-Length', str(len(b))); self.end_headers(); self.wfile.write(b)
            def do_GET(self):
                if self.path == '/health': return self.out(me.health, {})
                if self.headers.get('Authorization') != 'Bearer testkey': return self.out(401, {'error': {'message': 'Invalid API Key'}})
                self.out(200, {'is_sleeping': me.sleeping})
            def do_POST(self):
                body = json.loads(self.rfile.read(int(self.headers['Content-Length'])))
                if self.headers.get('Authorization') != 'Bearer testkey': return self.out(401, {'error': {'message': 'Invalid API Key'}})
                if self.path == '/tokenize': return self.out(200, {'tokens': [0] * (len(body['content'].encode()) // 4)})
                me.requests.append(body)
                last = body['messages'][-1]['content']
                text = last if isinstance(last, str) else last[-1]['text']
                r = me.reply(body, text) if me.reply else {'text': 'Fine.'}
                if 'status' in r: return self.out(r['status'], {'error': r['error']})
                self.send_response(200); self.send_header('Content-Type', 'text/event-stream'); self.send_header('Connection', 'close'); self.end_headers()
                def ev(d): self.wfile.write(f'data: {json.dumps(d)}\n\n'.encode()); self.wfile.flush(); time.sleep(me.pace)
                try:
                    for k in range(r.get('steps', 3) + 1): ev({'choices': [{'delta': {}}], 'prompt_progress': {'total': 100, 'cache': 0, 'processed': 100 * k // r.get('steps', 3), 'time_ms': 1}})
                    if body['chat_template_kwargs']['enable_thinking']:
                        for w in 'Let me work it out carefully first.'.split(' '): ev({'choices': [{'delta': {'reasoning_content': w + ' '}}]})
                    for i in range(0, len(r['text']), 5): ev({'choices': [{'delta': {'content': r['text'][i:i + 5]}}]})
                    if r.get('die'): return
                    ev({'choices': [{'delta': {}, 'finish_reason': r.get('finish', 'stop')}], 'timings': {'predicted_per_second': 25}})
                    self.wfile.write(b'data: [DONE]\n\n')
                except (BrokenPipeError, ConnectionResetError): me.dropped = True
        self.server = ThreadingHTTPServer(('127.0.0.1', 0), H); self.server.daemon_threads = True
        self.port = self.server.server_address[1]; self.dropped = False
        threading.Thread(target=self.server.serve_forever, daemon=True).start()

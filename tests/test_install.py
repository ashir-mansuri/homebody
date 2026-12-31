"""Runs the download step against a local server that drops the connection, and with damaged files."""
import hashlib, http.server, os, pathlib, re, shutil, subprocess, tarfile, tempfile, threading, unittest
ROOT = pathlib.Path(__file__).resolve().parent.parent

class Install(unittest.TestCase):
    def setUp(self):
        self.t = pathlib.Path(tempfile.mkdtemp()); (self.t / 'srv').mkdir(); (self.t / 'home').mkdir()
        d = self.t / 'llama-b1'; d.mkdir(); (d / 'llama-server').write_text('#!/bin/sh\necho hi\n'); (d / 'libx.dylib').write_text('x')
        with tarfile.open(self.t / 'srv/engine', 'w:gz') as t: t.add(d, 'llama-b1')
        for n, size in (('vision', 300_000), ('model', 3_000_000)): (self.t / 'srv' / n).write_bytes(os.urandom(size))
        self.log, self.drop = [], 0; me = self
        class H(http.server.BaseHTTPRequestHandler):
            def log_message(self, *a): pass
            def do_GET(self):
                b = (me.t / 'srv' / self.path[1:]).read_bytes(); at = int(re.match(r'bytes=(\d+)', self.headers.get('Range', 'bytes=0')).group(1)); me.log.append((self.path[1:], at))
                if at >= len(b): self.send_response(416); self.send_header('Content-Length', '0'); self.end_headers(); return
                self.send_response(206 if at else 200); self.send_header('Content-Length', str(len(b) - at))
                if at: self.send_header('Content-Range', f'bytes {at}-{len(b) - 1}/{len(b)}')
                self.end_headers()
                if self.path == '/model' and me.drop: me.drop -= 1; self.wfile.write(b[at:at + 900_000]); self.wfile.flush(); self.connection.close(); return
                self.wfile.write(b[at:])
        self.s = http.server.ThreadingHTTPServer(('127.0.0.1', 0), H); threading.Thread(target=self.s.serve_forever, daemon=True).start()
        u = f'http://127.0.0.1:{self.s.server_address[1]}'; sha = lambda n: hashlib.sha256((self.t / 'srv' / n).read_bytes()).hexdigest()
        x = (ROOT / 'scripts/get-ai.sh').read_text()
        x = re.sub(r'engine_url=.*', f'engine_url="{u}/engine"', x); x = re.sub(r'model_url=.*', f'model_url="{u}/model"', x); x = re.sub(r'vision_url=.*', f'vision_url="{u}/vision"', x)
        for k, n in (('engine_sha', 'engine'), ('model_sha', 'model'), ('vision_sha', 'vision')): x = re.sub(k + r'="\w+"', f'{k}="{sha(n)}"', x)
        (self.t / 'get.sh').write_text(x.replace('sleep 5', 'sleep 0')); self.home = self.t / 'home/Library/Application Support/Homebody'
    def tearDown(self): self.s.shutdown(); shutil.rmtree(self.t)
    def go(self): return subprocess.run(['bash', str(self.t / 'get.sh')], env={**os.environ, 'HOME': str(self.t / 'home'), 'NO_PROXY': '*'}, capture_output=True, text=True)

    def test_dropped_connection_carries_on(self):
        self.drop = 2; r = self.go(); self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
        self.assertEqual([a for n, a in self.log if n == 'model'], [0, 900_000, 1_800_000])
        self.assertEqual((self.home / 'models/quick.gguf').read_bytes(), (self.t / 'srv/model').read_bytes()); self.assertTrue(os.access(self.home / 'engine/llama-server', os.X_OK)); self.assertTrue((self.home / 'engine/libx.dylib').exists())
        n = len(self.log); r = self.go(); self.assertEqual((r.returncode, len(self.log)), (0, n)); self.assertIn('already here', r.stdout)
    def test_closed_window_carries_on(self):
        (self.home / 'models').mkdir(parents=True); m = (self.t / 'srv/model').read_bytes(); (self.home / 'models/quick.gguf.part').write_bytes(m); (self.home / 'models/quick.gguf.part.for').write_text(hashlib.sha256(m).hexdigest() + '\n')
        r = self.go(); self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
    def test_wrong_file_is_refused(self):
        (self.t / 'srv/model').write_bytes(b'something else'); r = self.go(); self.assertEqual(r.returncode, 1); self.assertIn('not the one Homebody expects', r.stdout); self.assertFalse((self.home / 'models/quick.gguf').exists()); self.assertFalse((self.home / 'models/quick.gguf.part').exists())

class Files(unittest.TestCase):
    def test_app_and_installer_use_the_same_files(self):
        sh, sw = (ROOT / 'scripts/get-ai.sh').read_text(), (ROOT / 'mac/Engine.swift').read_text()
        names = re.findall(r'_file="\$home/(models/[\w.-]+)"', sh); self.assertEqual(len(names), 4)
        for n in names: self.assertIn(f'"{n}"', sw)
        self.assertEqual(len(set(re.findall(r'_sha="(\w{64})"', sh))), 5)

if __name__ == '__main__': unittest.main()

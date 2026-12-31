"""The web app, in a real browser, with a small real AI in place of the download.
Needs build/test-model.gguf (any small chat model), or HOMEBODY_TEST_MODEL set to one."""
import json, pathlib, shutil, tempfile, time, unittest
from playwright.sync_api import sync_playwright
import importlib.util
_spec = importlib.util.spec_from_file_location('homebody_site', pathlib.Path(__file__).with_name('site.py')); site = importlib.util.module_from_spec(_spec); _spec.loader.exec_module(site)
import samples
SAMPLES = pathlib.Path(__file__).parent / 'samples'
IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 26_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.1 Mobile/15E148 Safari/604.1'

@unittest.skipUnless(site.MODEL.exists(), 'no small test model')
class Site(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.pages, cls.hub = site.serve(site.Pages), site.serve(site.Hub, 'huggingface.co')
        cls.url = f'http://127.0.0.1:{cls.pages.server_port}/homebody/'; cls.p = sync_playwright().start()
        if not SAMPLES.exists(): samples.make() if hasattr(samples, 'make') else None
    @classmethod
    def tearDownClass(cls): cls.p.stop(); cls.pages.shutdown(); cls.hub.shutdown()
    def setUp(self): site.Pages.down = False; site.Hub.slow = 0; site.Hub.asked = []; self.dir = tempfile.mkdtemp(); self.open()
    def tearDown(self): self.c.close(); shutil.rmtree(self.dir, ignore_errors=True)

    def open(self, **k):
        k = {'viewport': {'width': 1180, 'height': 800}, **k}; n = site.MODEL.stat().st_size
        self.c = self.p.chromium.launch_persistent_context(self.dir, channel='chrome', color_scheme='dark', **k, args=['--no-sandbox', '--no-proxy-server', '--ignore-certificate-errors', f'--host-resolver-rules=MAP huggingface.co 127.0.0.1:{self.hub.server_port}'])
        brains = {i: {'label': i.title(), 'bytes': n, 'about': 'For tests.', 'url': f'https://huggingface.co/x/{i}.gguf'} for i in ('small', 'medium')}
        self.c.add_init_script(f'window.HOMEBODY_BRAINS = {json.dumps(brains)};')
        self.pg = self.c.pages[0]; self.errors, self.asked = [], set()
        self.c.on('request', lambda r: self.asked.add(r.url.split('/')[2]) if r.url.startswith('http') else None)
        self.pg.on('pageerror', lambda e: self.errors.append(str(e))); self.pg.on('console', lambda m: self.errors.append(m.text) if m.type == 'error' else None)
        self.pg.goto(self.url)
    def lamp(self, s, ms=90000): self.pg.wait_for_selector(f'body[data-lamp={s}]', timeout=ms)
    def until(self, js, s=60):  # the page does not allow eval, so Playwright's own waiting can't be used
        end = time.time() + s
        while not self.pg.evaluate(js): self.assertLess(time.time(), end, js); time.sleep(.1)
    def get(self): self.pg.click('.go'); self.lamp('awake')
    def ask(self, text):
        self.pg.fill('.composer textarea', text); self.pg.keyboard.press('Enter'); self.pg.wait_for_selector('.send[aria-label=Send]', timeout=300000, state='attached'); self.assertEqual(self.pg.query_selector_all('.oops:not([hidden])'), []); return self.pg.inner_text('.ai:last-child')
    def chat(self): return self.pg.evaluate('''() => new Promise((ok) => { const r = indexedDB.open('homebody'); r.onsuccess = () => { const q = r.result.transaction('chats').objectStore('chats').getAll(); q.onsuccess = () => ok(q.result.map((c) => JSON.parse(c.json)).sort((a, b) => b.at - a.at)[0]); }; })''')
    def sent(self): return [m for m in self.chat()['messages'] if m['role'] == 'user'][-1]['sent']

    def test_from_first_visit_to_working_without_internet(self):
        self.pg.wait_for_selector('.get'); self.assertTrue(self.pg.evaluate('crossOriginIsolated')); self.assertTrue(self.pg.is_checked('[value=medium]'))
        # a download that is stopped carries on from where it was
        site.Hub.slow = 0.12; self.pg.click('.go'); self.until("document.querySelector('.get progress').value > 0.4"); self.pg.click('.get .load button'); self.pg.wait_for_selector('.go:visible')
        self.pg.reload(); self.pg.wait_for_selector('.get'); site.Hub.slow = 0; site.Hub.asked = []; self.get()
        self.assertTrue(site.Hub.asked and not any(r in (None, 'bytes=0-') for r in site.Hub.asked), site.Hub.asked)
        self.assertGreater(len(self.ask('What is tea?')), 3)
        site.Pages.down = True; hub = self.c.new_page(); hub.close(); self.c.set_offline(True); asked = len(site.Hub.asked)
        self.pg.reload(); self.lamp('awake'); self.pg.click('.chat button'); self.pg.wait_for_selector('.said:has-text("What is tea?")'); self.assertGreater(len(self.ask('And coffee?')), 3); self.assertEqual(len(site.Hub.asked), asked)
        self.assertEqual({a for a in self.asked if not a.startswith('127.0.0.1')}, {'huggingface.co'})
        self.assertEqual([e for e in self.errors if 'Failed to load resource' not in e and 'ERR_' not in e], [])

    def test_stopping_and_starting_again(self):
        self.get(); self.pg.fill('.composer textarea', 'Tell me a very long story.'); self.pg.keyboard.press('Enter'); self.pg.wait_for_selector('.ai .md', timeout=90000); self.pg.click('.send'); self.pg.wait_for_selector('.note:has-text("You stopped")')
        self.assertGreater(len(self.ask('Hello')), 0)
        # deleting and undoing
        self.pg.hover('.chat'); self.pg.click('.chat .bin'); self.pg.wait_for_selector('.chat', state='detached'); self.pg.click('.toast button'); self.pg.wait_for_selector('.chat')
        self.pg.fill('.find input', 'long story'); self.pg.wait_for_timeout(400); self.assertEqual(self.pg.locator('.chat').count(), 1); self.pg.fill('.find input', 'zebra'); self.pg.wait_for_selector('.none')

    def test_reading_files(self):
        self.get()
        for files, words in ((('handbook.pdf', 'lease.docx'), ('[page ',)), (('purchases.xlsx', 'deck.pptx'), ('Worked out by the app from every row', '[slide 1]'))):
            self.pg.click('text=New chat'); self.pg.set_input_files('.composer input[type=file]', [str(SAMPLES / f) for f in files]); self.until("document.querySelectorAll('.chip').length === 2 && !document.querySelector('.chip.busy')"); self.ask('What is this about?'); s = self.sent()
            for w in (*[f'File "{f}"' for f in files], *words): self.assertIn(w, s)
        self.assertEqual(self.errors, [])

    PAPERS = {'Insurance/CarInsurance 2026.txt': 'Car insurance policy number KX-4471-09. Renewal is due on 14 March.', 'Home/rent.txt': 'The monthly rent is 18,500 rupees.', 'notes.md': 'Buy milk.', '.hidden.txt': 'policy number secret', 'photo.png': 'x'}
    def papers(self):
        self.pg.evaluate('''async (files) => { const root = await (await navigator.storage.getDirectory()).getDirectoryHandle('Papers', { create: true });
            for (const [p, t] of Object.entries(files)) { const s = p.split('/'), n = s.pop(); let d = root; for (const x of s) d = await d.getDirectoryHandle(x, { create: true }); const w = await (await d.getFileHandle(n, { create: true })).createWritable(); await w.write(t); await w.close(); } }''', self.PAPERS)
        self.pg.evaluate("window.showDirectoryPicker = async () => (await navigator.storage.getDirectory()).getDirectoryHandle('Papers')")

    def test_finding_a_fact_in_a_folder(self):
        self.get(); self.papers()
        self.pg.click('.side >> text=Folders'); self.pg.click('.add'); self.pg.wait_for_selector('text=3 files read'); self.pg.keyboard.press('Escape')
        self.ask('What is my car insurance policy number?'); self.assertIn('KX-4471-09', self.sent()); self.assertNotIn('secret', self.sent()); self.assertIn('CarInsurance 2026.txt', self.pg.inner_text('.found')); self.assertIn('Papers/Insurance', self.pg.inner_text('.found'))
        # a changed file is read again, and everything is still there after a restart
        self.PAPERS = {'Home/rent.txt': 'The monthly rent is now 21,000 rupees.'}; self.papers()
        for _ in range(6): self.pg.reload(); self.lamp('awake'); self.until("document.querySelector('.count').innerText === '3'", 15)
        self.pg.click('text=New chat'); self.ask('How much is the monthly rent?'); self.assertIn('21,000', self.sent()); self.assertNotIn('18,500', self.sent())
        with self.c.expect_page() as shown: self.pg.locator('.found [data-do=open-file]').first.click()
        self.assertIn('21,000', shown.value.inner_text('body')); shown.value.close()
        self.pg.click('.side >> text=Folders'); self.pg.click('[data-do=folder-remove]'); self.pg.wait_for_selector('.folder', state='detached')
        self.assertEqual(self.errors, [])

    def test_folder_in_a_browser_that_hands_it_over_once(self):
        self.get(); d = pathlib.Path(tempfile.mkdtemp()) / 'Papers'
        for p, t in self.PAPERS.items(): (d / p).parent.mkdir(parents=True, exist_ok=True); (d / p).write_text(t)
        self.pg.evaluate('delete window.showDirectoryPicker; window.showDirectoryPicker = undefined'); self.pg.click('.side >> text=Folders')
        with self.pg.expect_file_chooser() as f: self.pg.click('.add')
        f.value.set_files(str(d)); self.pg.wait_for_selector('text=3 files read on'); self.pg.keyboard.press('Escape'); self.ask('What is the car insurance policy number?'); self.assertIn('KX-4471-09', self.sent())

    def test_choosing_another_ai(self):
        self.get(); self.pg.click('text=Settings'); self.assertIn('In use', self.pg.inner_text('.brain.on')); self.pg.click('.brain:not(.on) >> text=Get'); self.pg.wait_for_selector('.get'); self.assertTrue(self.pg.is_checked('[value=small]')); self.assertIn('Keep using Medium', self.pg.inner_text('.back')); self.get()
        self.pg.click('text=Settings'); self.assertIn('Small', self.pg.inner_text('.brain.on')); self.pg.click('.brain.on [data-do=brain-delete]'); self.lamp('awake'); self.pg.click('text=Settings'); self.pg.wait_for_selector('.brain.on:has-text("Medium")')

    def test_a_second_tab_says_so(self):
        self.get(); two = self.c.new_page(); two.goto(self.url); two.wait_for_selector('.toast:has-text("already open")', timeout=20000); self.assertIn('Start it again', two.inner_text('.status'))
        self.pg.close(); self.pg = two; two.click('text=Start it again'); self.lamp('awake'); self.assertGreater(len(self.ask('Hello')), 0)

    def test_on_a_phone(self):
        self.c.close(); self.open(viewport={'width': 390, 'height': 760}, user_agent=IPHONE, has_touch=True, is_mobile=True, device_scale_factor=2)
        self.pg.wait_for_selector('.get'); self.assertTrue(self.pg.is_checked('[value=small]')); self.assertIn('Add to Home Screen', self.pg.inner_text('.first')); self.get()
        wide = lambda: self.pg.evaluate('document.documentElement.scrollWidth'); self.assertEqual(wide(), 390)
        self.assertFalse(self.pg.is_visible('.side')); self.pg.tap('.menu'); self.pg.wait_for_selector('.side:visible'); self.pg.wait_for_timeout(350); self.pg.tap('.side >> text=Settings'); self.pg.wait_for_selector('dialog[open]'); self.pg.wait_for_selector('.side', state='hidden'); self.pg.keyboard.press('Escape')
        self.pg.fill('.composer textarea', 'Hello'); self.pg.tap('.send'); self.pg.wait_for_selector('.ai .md', timeout=60000); self.pg.wait_for_selector('.send[aria-label=Send]', timeout=300000, state='attached'); self.assertEqual(wide(), 390)

if __name__ == '__main__': unittest.main()

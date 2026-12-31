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
        cls.pages, cls.hub, cls.cloud = site.serve(site.Pages), site.serve(site.Hub, 'huggingface.co'), site.serve(site.Cloud, 'cloud')
        cls.url = f'http://127.0.0.1:{cls.pages.server_port}/homebody/'; cls.p = sync_playwright().start()
        if not SAMPLES.exists(): samples.make() if hasattr(samples, 'make') else None
    @classmethod
    def tearDownClass(cls): cls.p.stop(); cls.pages.shutdown(); cls.hub.shutdown()
    def setUp(self): site.Pages.down = False; site.Hub.slow = 0; site.Hub.asked = []; site.Cloud.asked = []; site.Cloud.used_up = set(); self.dir = tempfile.mkdtemp(); self.open()
    def tearDown(self): self.c.close(); shutil.rmtree(self.dir, ignore_errors=True)

    def open(self, **k):
        k = {'viewport': {'width': 1180, 'height': 800}, **k}; n = site.MODEL.stat().st_size
        self.c = self.p.chromium.launch_persistent_context(self.dir, channel='chrome', color_scheme='dark', **k, args=['--no-sandbox', '--no-proxy-server', '--ignore-certificate-errors', f'--host-resolver-rules=MAP huggingface.co 127.0.0.1:{self.hub.server_port}, MAP generativelanguage.googleapis.com 127.0.0.1:{self.cloud.server_port}, MAP api.groq.com 127.0.0.1:{self.cloud.server_port}'])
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
        self.pg.fill('.composer textarea', text); self.pg.keyboard.press('Enter'); self.pg.wait_for_selector('.send[aria-label=Send]', timeout=300000, state='attached'); self.assertEqual(self.pg.locator('.ai:last-child .oops').count(), 0, self.pg.inner_text('.ai:last-child')); return self.pg.inner_text('.ai:last-child')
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

    KEY = 'k' * 39
    def go_online(self):
        self.pg.click('.instead'); self.pg.wait_for_selector('.key input'); self.pg.fill('.key input', self.KEY); self.pg.click('.key button'); self.pg.wait_for_selector('dialog[open]', state='detached'); self.pg.wait_for_selector('.pill[data-do=online][aria-pressed=true]')
    def test_online_without_any_download(self):
        self.pg.wait_for_selector('.get'); self.pg.click('.instead'); self.pg.fill('.key input', 'x' * 30); self.pg.click('.key button'); self.pg.wait_for_selector('.online .oops:has-text("did not accept your key")')
        self.pg.fill('.key input', self.KEY); self.pg.keyboard.press('Enter'); self.pg.wait_for_selector('.pill[data-do=online][aria-pressed=true]'); self.assertIn('goes to Google', self.pg.inner_text('.status')); self.assertIn('Good', self.pg.inner_text('.home h2').replace('Still up', 'Good'))
        self.assertIn('ચા સરસ છે.', self.ask('What is tea?')); q = site.Cloud.asked[-1]; self.assertEqual((q['model'], q['reasoning_effort']), ('gemini-3.5-flash-lite', 'minimal')); self.assertEqual(set(q), {'model', 'messages', 'stream', 'max_tokens', 'reasoning_effort', 'host'}); self.assertNotIn('without the internet', q['messages'][0]['content'])
        # the stronger model, and what happens when its free answers are used up
        self.pg.click('[data-do=think]'); self.ask('And coffee?'); self.assertEqual(site.Cloud.asked[-1]['model'], 'gemini-3.8-flash'); self.assertEqual(len(site.Cloud.asked[-1]['messages']), 4)
        site.Cloud.used_up = {'gemini-3.8-flash'}; self.ask('And milk?'); self.assertEqual([a['model'] for a in site.Cloud.asked[-2:]], ['gemini-3.8-flash', 'gemini-3.5-flash-lite'])
        site.Cloud.used_up.add('gemini-3.5-flash-lite'); self.pg.fill('.composer textarea', 'And water?'); self.pg.keyboard.press('Enter'); self.pg.wait_for_selector('.oops:has-text("free answers for now are used up"):has-text("starts counting again at")')
        self.assertEqual(self.asked & {'huggingface.co'}, set()); self.assertEqual({a for a in self.asked if not a.startswith('127.0.0.1')}, {'generativelanguage.googleapis.com'})
        # the key stays in this browser, and is still there after a restart
        self.pg.reload(); self.pg.wait_for_selector('.pill[data-do=online][aria-pressed=true]'); site.Cloud.used_up = set(); self.pg.click('.chat button'); self.pg.wait_for_selector('.said:has-text("And milk?")'); self.assertIn('ચા', self.ask('One more?')); self.assertNotIn(self.KEY, json.dumps(self.chat()))
        self.c.set_offline(True); self.pg.wait_for_selector('.status:has-text("There is no internet")'); self.c.set_offline(False); self.pg.wait_for_selector('.status:has-text("goes to Google")')
        self.pg.click('text=Settings'); self.pg.click('[data-do=key-forget]'); self.pg.wait_for_selector('.key input'); self.assertNotIn(self.KEY, self.pg.evaluate('JSON.stringify(localStorage)')); self.pg.keyboard.press('Escape'); self.assertEqual(self.pg.get_attribute('.pill[data-do=online]', 'aria-pressed'), 'false')
        self.assertEqual([e for e in self.errors if '400' not in e and '429' not in e and 'ERR_' not in e], [])

    def test_nothing_from_this_device_goes_online(self):
        self.get(); self.papers(); self.pg.click('.side >> text=Folders'); self.pg.click('.add'); self.pg.wait_for_selector('text=3 files read'); self.pg.keyboard.press('Escape')
        self.pg.click('text=Settings'); self.pg.fill('[name=about]', 'I am SECRETNAME'); self.pg.press('[name=about]', 'Tab'); self.pg.keyboard.press('Escape'); self.ask('What is my car insurance policy number?'); self.assertIn('KX-4471-09', self.sent())
        self.pg.click('[data-do=online]'); self.pg.fill('.key input', self.KEY); self.pg.click('.key button'); self.pg.wait_for_selector('.toast:has-text("Online is on")'); self.assertEqual(self.pg.locator('.said').count(), 0)  # a new chat
        self.assertEqual(self.pg.get_attribute('[data-do=use-folders]', 'aria-pressed'), 'false'); self.ask('What is my car insurance policy number?'); self.pg.click('[data-do=use-folders]'); self.pg.wait_for_selector('.toast:has-text("Folder search works only on this device")')
        self.ask('Tell me more'); all_sent = json.dumps(site.Cloud.asked); self.assertEqual(len(site.Cloud.asked), 2)
        for secret in ('KX-4471', 'SECRETNAME', 'CarInsurance', 'Papers'): self.assertNotIn(secret, all_sent)
        # back on this device in the same chat, and then online again: that has to be a new chat
        self.pg.click('[data-do=online]'); self.lamp('awake'); self.ask('PRIVATEWORD'); self.assertEqual(len(site.Cloud.asked), 2); self.pg.click('[data-do=online]'); self.pg.wait_for_selector('.toast:has-text("new online chat")'); self.ask('Hello'); self.assertNotIn('PRIVATEWORD', json.dumps(site.Cloud.asked)); self.assertEqual(len(site.Cloud.asked[-1]['messages']), 2)
        # an old chat from this device stays here, even while the next new chat would be online
        self.pg.click('.chat:last-of-type button'); self.pg.wait_for_selector('.said:has-text("policy number")'); self.assertEqual(self.pg.get_attribute('[data-do=online]', 'aria-pressed'), 'false'); self.ask('Thanks'); self.assertEqual(len(site.Cloud.asked), 3)

    def test_files_and_images_online(self):
        self.pg.wait_for_selector('.get'); self.go_online(); self.pg.set_input_files('.composer input[type=file]', str(SAMPLES / 'lease.docx')); self.until("document.querySelectorAll('.chip').length === 1 && !document.querySelector('.chip.busy')"); self.ask('Summarise this'); self.assertIn('File "lease.docx"', site.Cloud.asked[-1]['messages'][-1]['content'])
        self.pg.click('text=New chat'); self.pg.set_input_files('.composer input[type=file]', str(site.ROOT / 'site/icon-192.png')); self.pg.wait_for_selector('.chip.pic'); self.ask('What is this?'); self.assertEqual([p['type'] for p in site.Cloud.asked[-1]['messages'][-1]['content']], ['image_url', 'text'])
        # Groq: short chats, no images
        self.pg.click('text=Settings'); self.pg.select_option('[name=service]', 'groq'); self.pg.wait_for_selector('.key input'); self.pg.fill('.key input', self.KEY); self.pg.click('.key button'); self.pg.wait_for_selector('[data-do=key-forget]'); self.pg.keyboard.press('Escape')
        self.pg.click('text=New chat'); self.pg.wait_for_selector('.status:has-text("goes to Groq")'); self.ask('Hello'); q = site.Cloud.asked[-1]; self.assertEqual((q['host'], q['model'], q['reasoning_effort']), ('api.groq.com', 'openai/gpt-oss-120b', 'low')); self.assertLessEqual(q['max_tokens'], 2000)
        self.pg.set_input_files('.composer input[type=file]', str(site.ROOT / 'site/icon-192.png')); self.pg.wait_for_selector('.chip.pic'); self.pg.keyboard.press('Enter'); self.pg.wait_for_selector('.oops:has-text("can’t look at images")')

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

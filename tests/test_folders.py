"""Finds single facts in a folder of mixed files, with the real reader, the real index and a scripted AI."""
import os, shutil, unittest
from harness import *
from fake_engine import FakeEngine
import samples

class Folders(unittest.TestCase):
    @classmethod
    def setUpClass(c): samples.make(); c.p = sync_playwright().start()
    @classmethod
    def tearDownClass(c): c.p.stop()
    def setUp(self):
        self.t = pathlib.Path(tempfile.mkdtemp(prefix='hb', dir='/tmp')); f = self.f = self.t / 'Papers'; (f / 'Home').mkdir(parents=True); (f / 'Work').mkdir()
        for n in ('purchases.xlsx', 'handbook.pdf', 'deck.pptx', 'stock.csv'): shutil.copy(SAMPLES / n, f / 'Work' / n)
        shutil.copy(SAMPLES / 'lease.docx', f / 'Home/lease.docx')
        (f / 'Home/CarInsurance_2026.txt').write_text('Motor cover for the Honda.\nPolicy number KX-4471-09. Premium 12,480 rupees. Renewal on 14 March 2027.')
        for i in range(12): (f / f'Work/nordlicht {i}.txt').write_text(f'Letter {i} from Nordlicht GmbH about order {7000 + i}.')
        (f / 'Work/locked.docx').write_bytes(b'not a zip'); (f / 'Home/ticket.png').write_bytes(b'x')
        self.e = FakeEngine(); self.e.reply = self.ai; self.words = ''; self.said = 'Fine.'
        self.mac = Mac(self.t / 'index.db'); self.mac.next_folder = f
        self.pg, _, self.b = session(self.p, self.e.port, context=16384, mac=self.mac); self.pg.wait_for_selector('body[data-lamp=awake]')
    def tearDown(self): self.b.close(); self.mac.index.kill(); shutil.rmtree(self.t); self.assertEqual(self.pg.errors, [])
    def ai(self, body, text): return {'text': self.words if 'Their files will be searched' in text else self.said}
    def add(self):
        self.pg.click('.side >> text=Folders'); self.pg.click('text=Add a folder'); self.pg.wait_for_selector('text=files read'); self.pg.wait_for_function("() => document.querySelector('.count').textContent === '18'"); self.pg.keyboard.press('Escape')
    def ask(self, text): self.pg.fill('.composer textarea', text); self.pg.keyboard.press('Enter'); self.pg.wait_for_timeout(120); idle(self.pg)
    def sent(self): return self.e.requests[-1]['messages'][-1]['content']

    def test_one_fact_among_the_files(self):
        self.add(); self.assertEqual(self.pg.get_attribute('[data-do=use-folders]', 'aria-pressed'), 'true')
        self.said = 'Your policy number is **KX-4471-09** (CarInsurance_2026.txt).'; self.words = 'policy number, car insurance, motor, vehicle'
        self.ask('What is my car insurance policy number?')
        t = self.sent(); self.assertIn('File "CarInsurance_2026.txt" in', t); self.assertIn('KX-4471-09', t); self.assertIn('(18 files)', t)
        top = self.pg.locator('.hit').first; self.assertIn('CarInsurance_2026.txt', top.inner_text()); self.assertEqual(self.pg.locator('.hit:visible').count(), 1)
        top.locator('summary > span').click(); self.assertIn('KX-4471-09', self.pg.locator('.hit mark').all_inner_texts()); self.assertEqual(self.pg.locator('.check').count(), 0)
        self.pg.click('text=Show in Finder'); self.assertEqual(len(self.mac.ops('reveal')), 1); self.pg.locator('.hit button', has_text='Open').first.click(); self.assertEqual(len(self.mac.ops('open-file')), 1)
        self.assertEqual(self.mac.chats and json.loads(list(self.mac.chats.values())[0])['messages'][0]['hits']['files'][0]['name'], 'CarInsurance_2026.txt')

    def test_every_kind_of_file(self):
        self.add()
        for q, name, fact in (('When are forklift batteries watered?', 'handbook.pdf', '[page 17]'), ('What is the notice period?', 'lease.docx', 'Notice | 60 days'), ('What is on slide 7, point 7 lead time?', 'deck.pptx', 'lead time is 21 days'), ('How much is Rope pro on hand?', 'stock.csv', 'Rope "pro" | 35'), ('Total amount by supplier for Sagar Exports', 'purchases.xlsx', 'Amount EUR by Supplier'), ('Find PO 4623', 'purchases.xlsx', '4623 | ')):
            self.pg.click('text=New chat'); self.ask(q); t = self.sent(); self.assertIn(f'File "{name}"', t, q); self.assertIn(fact, t, q); self.assertLess(len(t), 16000)

    def test_other_words_for_the_same_thing(self):
        self.add(); self.words = 'tenant, landlord, monthly payment, lease'
        self.ask('What rent do I owe?'); self.assertIn('The tenant pays 1,850 dollars', self.sent())
        ask = self.e.requests[-2]['messages'][-1]['content']; self.assertIn('What rent do I owe?', ask)
        n = len(self.e.requests); self.pg.click('text=New chat'); self.ask('What is my car insurance policy number?'); self.assertEqual(len(self.e.requests), n + 1)  # clear at once, so no extra step
        self.words = 'deposit'; self.ask('mari deposit ketli che?'); self.assertIn('ketli', self.sent())  # Gujarati in English letters

    def test_which_files_mention(self):
        self.add(); self.ask('Which files mention Nordlicht?'); t = self.sent(); self.assertRegex(t, r'Files that contain every one of these words \(Nordlicht\): 13\.')
        for i in range(12): self.assertIn(f'nordlicht {i}.txt', t)
        self.pg.click('.found .more'); self.assertEqual(self.pg.locator('.hit:visible').count(), 13)

    def test_a_wrong_number_is_pointed_out(self):
        self.add(); self.said = 'The premium is 12,840 rupees and the renewal is on 14 March 2027.'; self.ask('What is my insurance premium?')
        self.assertEqual(self.pg.inner_text('.check'), '12,840 is not written in the text that was found. Check it before you use it.')
        self.said = 'The premium is 12480 rupees.'; self.pg.click('[data-do=again]'); self.pg.wait_for_timeout(120); idle(self.pg); self.assertEqual(self.pg.locator('.check').count(), 0)

    def test_follow_up_and_nothing_found(self):
        self.add(); self.ask('When are forklift batteries watered?'); self.ask('Who waters the forklift batteries?'); self.assertNotIn('Forklift batteries must be watered', self.sent())  # already given
        self.assertIn('Forklift batteries must', self.e.requests[-1]['messages'][1]['content'])
        self.ask('zebra unicorn'); self.assertIn('nothing new was found for these words: zebra, unicorn', self.sent()); self.assertIn('Nothing new matched', self.pg.locator('.found').last.inner_text())
        n = len(self.e.requests); self.ask('Can you find it?'); self.assertEqual(self.sent(), 'Can you find it?'); self.assertEqual(len(self.e.requests), n + 1)  # nothing to search for

    def test_new_and_changed_files_count_at_once(self):
        self.add(); (self.f / 'Home/passport.txt').write_text('Passport expires on 9 May 2031.'); self.ask('When does my passport expire?'); self.assertIn('9 May 2031', self.sent())
        (self.f / 'Home/passport.txt').write_text('New passport, expires on 2 June 2036, ok.'); self.pg.click('text=New chat'); self.ask('When does my passport expire?'); self.assertIn('2 June 2036', self.sent()); self.assertNotIn('2031', self.sent())
        os.remove(self.f / 'Home/passport.txt'); self.pg.click('text=New chat'); self.ask('When does my passport expire?'); self.assertNotIn('2036', self.sent())

    def test_folder_screen(self):
        self.pg.click('.home >> text=Find in my folders'); self.assertTrue(self.pg.is_visible('dialog.folders')); self.pg.keyboard.press('Escape'); self.add()
        self.pg.click('.side >> text=Folders'); self.pg.click('text=1 file could not be read'); self.pg.wait_for_selector('.folders li'); self.assertIn('damaged or password protected', self.pg.inner_text('.folders li'))
        self.pg.click('[name=images]'); self.pg.wait_for_function("() => document.querySelector('.count').textContent === '19'"); self.pg.keyboard.press('Escape'); self.ask('Which seat on the boarding pass?'); self.assertIn('seat 14C', self.sent())
        self.pg.click('.side >> text=Folders'); self.pg.click('[data-do=folder-remove]'); self.pg.wait_for_function("() => document.querySelector('.count').textContent === ''"); self.pg.keyboard.press('Escape'); self.ask('Which seat again?'); self.assertEqual(self.sent(), 'Which seat again?'); self.assertEqual(self.pg.get_attribute('[data-do=use-folders]', 'aria-pressed'), 'false')

    def test_switched_off_means_no_search(self):
        self.add(); self.pg.click('[data-do=use-folders]'); self.ask('What is my policy number?'); self.assertEqual(self.sent(), 'What is my policy number?'); self.assertEqual(self.pg.locator('.found').count(), 0)

if __name__ == '__main__': unittest.main()

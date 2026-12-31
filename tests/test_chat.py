"""The whole interface, driven like a person would, against a scripted engine."""
import unittest
from harness import *
from fake_engine import FakeEngine
import samples

class Chat(unittest.TestCase):
    @classmethod
    def setUpClass(c): samples.make(); c.p = sync_playwright().start()
    @classmethod
    def tearDownClass(c): c.p.stop()
    def setUp(self): self.e = FakeEngine(); self.b = None; self.open()
    def open(self, **k):
        if self.b: self.b.close()
        self.pg, self.mac, self.b = session(self.p, self.e.port, context=16384, **k); self.pg.wait_for_selector('body[data-lamp=awake]')
    def tearDown(self): self.b.close(); self.assertEqual([e for e in self.pg.errors if 'ERR_' not in e and 'status of' not in e], [])
    def ask(self, text, wait=True):
        self.pg.fill('.composer textarea', text); self.pg.keyboard.press('Enter')
        if wait: self.pg.wait_for_timeout(60); idle(self.pg)
    def add(self, *names):
        self.pg.set_input_files('input[type=file]', [str(SAMPLES / n) for n in names]); self.pg.wait_for_selector('.chip:not(.busy)')
        self.pg.wait_for_selector('.chip.busy', state='detached')
    def sent(self, i=-1):
        c = self.e.requests[i]['messages'][-1]['content']; return c if isinstance(c, str) else c[-1]['text']

    def test_chat_is_saved_and_comes_back(self):
        self.ask('What is an incoterm?'); self.ask('Give one example')
        m = self.e.requests[-1]['messages']
        self.assertEqual([x['role'] for x in m], ['system', 'user', 'assistant', 'user']); self.assertEqual(self.e.requests[-1]['chat_template_kwargs'], {'enable_thinking': False})
        self.pg.click('text=New chat'); self.assertTrue(self.pg.is_visible('.home'))
        self.ask('Second chat')
        self.assertEqual(self.pg.locator('.chat').count(), 2)
        self.pg.click('.chat button:has-text("incoterm")'); self.assertEqual(self.pg.locator('article').count(), 4)
        self.pg.fill('.find input', 'incoterm'); self.pg.wait_for_timeout(300); self.assertEqual(self.pg.locator('.chat').count(), 1)
        self.pg.fill('.find input', ''); self.pg.wait_for_timeout(300)
        self.pg.hover('.chat.on'); self.pg.click('.chat.on .bin'); self.assertEqual(self.pg.locator('.chat').count(), 1); self.assertEqual(len(self.mac.chats), 1)
        self.pg.click('.toast button'); self.pg.wait_for_timeout(100); self.assertEqual(len(self.mac.chats), 2)

    def test_long_pdf_sends_only_what_matters_then_all_of_it(self):
        self.add('handbook.pdf'); self.ask('When are forklift batteries watered?')
        t = self.sent(); self.assertIn('[page 17]', t); self.assertIn('Thursday', t); self.assertLess(len(t), 16000); self.assertIn('passages that best match', t); self.assertTrue(t.endswith('When are forklift batteries watered?'))
        line = self.pg.inner_text('.read'); self.assertRegex(line, r'Read pages? .*17.* of handbook\.pdf')
        before = len(t); self.ask('Thanks!'); self.assertEqual(self.sent(), 'Thanks!')
        self.ask('Who checks insurance?'); self.assertNotIn('Thursday', self.sent())  # not sent twice
        self.pg.click('text=Read the whole file >> nth=-1'); self.pg.wait_for_timeout(80); idle(self.pg)
        self.assertIn('all of handbook.pdf', self.pg.locator('.read').last.inner_text())
        full = ''.join(m['content'] for m in self.e.requests[-1]['messages']); [self.assertIn(f'[page {i}]', full) for i in range(1, 31)]

    def test_very_long_file_is_read_in_parts(self):
        self.e.reply = lambda b, t: {'text': 'Nothing here.' if 'This is part' in t and 'ITEM-7777' not in t else 'Note: ITEM-7777 is late, line 7777.' if 'This is part' in t else 'ITEM-7777 is late.'}
        self.pg.set_input_files('input[type=file]', {'name': 'log.txt', 'mimeType': 'text/plain', 'buffer': '\n'.join(f'ITEM-{i} arrived on time at the dock' if i != 7777 else 'ITEM-7777 is late' for i in range(9000)).encode()})
        self.pg.wait_for_selector('.chip:not(.busy)'); self.ask('Summarise everything')
        parts = [r for r in self.e.requests if 'This is part' in str(r['messages'])]; self.assertGreater(len(parts), 5)
        self.assertIn('ITEM-7777 is late', self.sent()); self.assertNotIn('Nothing here', self.sent()); self.assertIn('part by part', self.pg.inner_text('.read'))
        for i in range(9000):
            if not any(f'ITEM-{i} ' in str(r['messages']) for r in parts): self.fail(f'line {i} was never read')

    def test_excel_totals_go_along(self):
        self.add('purchases.xlsx'); self.ask('Which supplier gets the most money?'); self.assertIn('Amount EUR by Supplier:', self.sent()); self.assertIn('Worked out by the app', self.sent())

    def test_image_and_its_text(self):
        import io; from PIL import Image
        b = io.BytesIO(); Image.new('RGB', (3000, 2000), '#c33').save(b, 'PNG')
        self.pg.set_input_files('input[type=file]', {'name': 'shot.png', 'mimeType': 'image/png', 'buffer': b.getvalue()}); self.pg.wait_for_selector('.chip.pic img'); self.pg.wait_for_selector('.send:not(:disabled)')
        self.pg.click('.send'); self.pg.wait_for_timeout(100); idle(self.pg)
        c = self.e.requests[-1]['messages'][-1]['content']; self.assertEqual([x['type'] for x in c], ['image_url', 'text']); self.assertEqual(c[1]['text'], 'What does this show?')
        im = Image.open(io.BytesIO(base64.b64decode(c[0]['image_url']['url'].split(',')[1]))); self.assertEqual(im.size, (1600, 1067))

    def test_thinking_stop_and_errors(self):
        self.pg.click('[data-do=think]'); self.ask('Hard one'); self.assertTrue(self.e.requests[-1]['chat_template_kwargs']['enable_thinking']); self.assertIn('How it thought', self.pg.inner_text('.thread')); self.assertTrue(self.mac.settings['think'])
        self.e.pace = 0.05; self.e.reply = lambda b, t: {'text': 'word ' * 200}
        self.ask('Long one', wait=False); self.pg.wait_for_selector('.ai:last-child .md'); self.pg.keyboard.press('Escape'); idle(self.pg)
        self.assertIn('You stopped this answer', self.pg.inner_text('.ai:last-child')); self.pg.wait_for_timeout(300); self.assertTrue(self.e.dropped)
        self.e.pace = 0.001; self.e.reply = lambda b, t: {'text': 'half an ans', 'die': True}
        self.ask('Break'); self.assertIn('stopped in the middle', self.pg.inner_text('.ai:last-child'))
        self.e.reply = lambda b, t: {'status': 400, 'error': {'type': 'exceed_context_size_error', 'message': 'x'}}
        self.ask('Too long'); self.assertIn('too long for the AI', self.pg.inner_text('.ai:last-child'))
        self.e.reply = None; self.pg.click('[data-do=again]'); self.pg.wait_for_timeout(100); idle(self.pg); self.assertIn('Fine.', self.pg.inner_text('.ai:last-child')); self.assertEqual(self.sent(), 'Too long')

    def test_edit_question(self):
        self.add('lease.docx'); self.ask('What is the deposit?'); self.assertIn('Deposit | 1,850', self.sent())
        self.pg.hover('.you'); self.pg.click('[data-do=edit]'); self.assertEqual(self.pg.input_value('.composer textarea'), 'What is the deposit?'); self.assertIn('lease.docx', self.pg.inner_text('.tray'))
        self.ask('What is the notice period?'); self.assertIn('Notice | 60 days', self.sent()); self.assertEqual(self.pg.locator('article').count(), 2)

    def test_long_chat_lets_go_of_the_oldest(self):
        self.e.reply = lambda b, t: {'text': 'long answer ' * 700}
        for i in range(16): self.ask(f'Question {i} ' + 'pad ' * 1200)
        sizes = [sum(len(m['content']) // 4 for m in r['messages']) for r in self.e.requests]; self.assertLess(max(sizes), 11600)
        firsts = [r['messages'][1]['content'].split(' pad')[0] for r in self.e.requests]; self.assertEqual(firsts[-1] != 'Question 0', True); self.assertLessEqual(len(set(firsts)), 6)  # moves in big steps, not every turn
        for r in self.e.requests: self.assertEqual(r['messages'][1]['role'], 'user')

    def test_switching_chats_while_it_answers(self):
        self.e.pace = 0.03; self.e.reply = lambda b, t: {'text': 'alpha beta gamma delta ' * 12}
        self.ask('Slow', wait=False); self.pg.wait_for_selector('.ai .md'); self.pg.click('text=New chat'); self.assertTrue(self.pg.is_visible('.home'))
        self.pg.click('.chat button:has-text("Slow")'); idle(self.pg); self.assertEqual(self.pg.inner_text('.ai .md').strip(), ('alpha beta gamma delta ' * 12).strip())
        self.assertIn('delta', list(self.mac.chats.values())[0])

    def test_voice(self):
        self.e.reply = lambda b, t: {'text': 'First sentence. Second one here. Third'}
        self.pg.click('.tools [data-do=mic]'); self.pg.wait_for_timeout(50); self.assertEqual(len(self.mac.ops('listen')), 1)
        for m in ({'level': 0.4}, {'text': 'what time'}, {'text': 'What time is it', 'done': True}): self.pg.evaluate('(m) => { HB.heard(m); }', m)
        self.pg.wait_for_timeout(150); idle(self.pg); self.assertEqual([c['text'] for c in self.mac.ops('say')], ['First sentence.', 'Second one here.', 'Third'])
        self.pg.keyboard.press('Escape'); self.assertEqual(len(self.mac.ops('hush')), 1)

    def test_waking_resting_and_stopped(self):
        self.e.health = 503; self.pg.reload(); self.pg.wait_for_selector('body[data-lamp=waking]'); self.ask('Early question', wait=False); self.pg.wait_for_timeout(500); self.assertIn('Waking up', self.pg.inner_text('.ai')); self.assertEqual(len(self.e.requests), 0)
        self.e.health = 200; idle(self.pg); self.assertIn('Fine.', self.pg.inner_text('.ai'))
        self.pg.evaluate("HB.engine({ state: 'off', why: 'Gone' })"); self.pg.click('text=Start it again'); self.pg.wait_for_timeout(50); self.assertEqual(len(self.mac.ops('restart')), 1)

    def test_question_before_the_engine_answers_at_all(self):
        # The first moment after opening: nothing is listening yet
        down = {'on': True}; self.pg.route('**/health', lambda r: r.abort() if down['on'] else r.continue_()); self.pg.reload(); self.pg.wait_for_selector('body[data-lamp=waking]')
        self.ask('Very early question', wait=False); self.pg.wait_for_timeout(900); self.assertEqual(len(self.e.requests), 0); self.assertNotIn('stopped', self.pg.inner_text('.ai'))
        down['on'] = False; idle(self.pg); self.assertIn('Fine.', self.pg.inner_text('.ai')); self.pg.errors.clear()

    def test_answer_appears_while_the_window_is_hidden(self):
        self.pg.evaluate("() => { Object.defineProperty(document, 'hidden', { get: () => true }); window.requestAnimationFrame = () => 1; }")
        self.e.pace = 0.05; self.e.reply = lambda b, t: {'text': 'word ' * 60}; self.ask('Hidden', wait=False); self.pg.wait_for_timeout(1200); self.assertIn('word word', self.pg.inner_text('.ai')); idle(self.pg)

    def test_long_title_ends_at_a_word(self):
        self.ask('What is 17 + 25? Then explain in about 80 words how a bill of lading works.'); self.assertEqual(self.pg.inner_text('header h1'), 'What is 17 + 25? Then explain in about 80 words how a bill…')

    def test_settings(self):
        self.pg.click('text=Settings'); self.pg.fill('.settings textarea', 'I work in purchasing.'); self.pg.select_option('[name=look]', 'day'); self.assertEqual(self.pg.get_attribute('html', 'data-look'), 'day')
        self.pg.select_option('[name=shortcut]', 'cmd+shift+space'); self.pg.wait_for_selector('.toast'); self.pg.keyboard.press('Escape'); self.ask('Hello'); self.assertIn('I work in purchasing.', self.e.requests[-1]['messages'][0]['content'])

    def test_choosing_the_ai(self):
        self.pg.click('text=Settings'); self.pg.select_option('[name=brain]', 'careful'); self.pg.wait_for_timeout(100); self.assertEqual(self.mac.ops('brain')[0]['id'], 'careful'); self.assertEqual(self.mac.settings['brain'], 'careful'); self.pg.keyboard.press('Escape'); self.ask('Hello'); self.assertIn('Fine.', self.pg.inner_text('.ai'))
        self.mac.brains = ['quick']; self.pg.click('text=Settings'); self.assertTrue(self.pg.is_disabled('[name=brain]'))
        self.pg.keyboard.press('Escape'); self.pg.evaluate('HB.power({ low: true })'); self.assertIn('Low Power Mode is on', self.pg.inner_text('.status'))

    def test_nothing_can_leave(self):
        other = FakeEngine(); reached = []; other.server.RequestHandlerClass.do_GET = lambda h: (reached.append(h.path), h.out(200, {}))
        self.ask(f'![x](http://127.0.0.1:{other.port}/a.png) http://127.0.0.1:{other.port}/b'); self.assertEqual(self.pg.locator('.thread img').count(), 0)
        self.assertEqual(self.pg.evaluate("(u) => fetch(u).then(() => 'left', () => 'blocked')", f'http://127.0.0.1:{other.port}/c'), 'blocked')
        self.assertEqual(self.pg.evaluate("(u) => new Promise((r) => { const i = new Image(); i.onload = i.onerror = () => r('tried'); i.src = u; })", f'http://127.0.0.1:{other.port}/d.png'), 'tried')
        self.pg.wait_for_timeout(200); self.assertEqual(reached, []); self.pg.errors.clear()

    def test_quick_bar(self):
        self.open(mode='quick', size=(680, 640)); self.assertEqual(self.pg.locator('.side').count(), 0); start = self.mac.ops('fit')[-1]['height']; self.assertLess(start, 80)
        self.ask('Quick one'); self.pg.wait_for_timeout(100); self.assertGreater(self.mac.ops('fit')[-1]['height'], start + 60)
        self.pg.click('text=Continue in the window'); self.pg.wait_for_timeout(100); self.assertEqual(self.mac.ops('open-main')[-1]['id'], list(self.mac.chats)[0]); self.assertTrue(self.pg.is_hidden('.scroll'))
        self.pg.evaluate("HB.ask({ text: 'Some selected text' })"); self.assertEqual(self.pg.input_value('textarea'), 'Some selected text\n\n'); self.pg.keyboard.press('Escape'); self.assertEqual(len(self.mac.ops('close-quick')), 1)

if __name__ == '__main__': unittest.main()

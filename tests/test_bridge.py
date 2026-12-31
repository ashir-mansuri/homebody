"""The interface and the Mac app are written in two languages. These tests compare them, so that
every request has exactly one answer, and every message from the Mac app has someone listening."""
import pathlib, re, unittest
ROOT = pathlib.Path(__file__).resolve().parent.parent
js = {p.name: p.read_text() for p in (ROOT / 'web').glob('*.js')}
swift = {p.name: p.read_text() for p in (ROOT / 'mac').glob('*.swift')}
def cases(code):
    out = []
    for line in re.findall(r'^\s*case (".*?)(?: where .*)?:', code, re.M): out += re.findall(r'"([\w-]+)"', line)
    return out

# Requests that only make sense in one of the two homes
ONLY_WEB = {'folder-allow', 'brain-delete', 'service', 'key-use', 'key-forget'}
ONLY_MAC = {'ocr', 'login', 'shortcut', 'folder', 'reveal', 'fit', 'open-main', 'open-folders', 'close-quick', 'checked'}
site = {n: (ROOT / 'site' / f'{n}.js').read_text() for n in ('site', 'library')}

class Bridge(unittest.TestCase):
    page = cases(swift['Page.swift']); librarian = cases(swift['Librarian.swift'])
    def test_every_request_has_one_answer(self):
        for name in ('app.js', 'folders.js', 'ai.js', 'reader.js'):
            for op in set(re.findall(r"\bmac\('([\w-]+)'", js[name])):
                if op in ONLY_WEB: continue
                homes = [n for n, c in (('Page.swift', self.page), ('Librarian.swift', self.librarian)) if op in c]
                self.assertTrue(homes, f'{name} asks for "{op}", but the Mac app has no answer')
                # Page.swift answers first. Only these two are passed on, and only for the reading page.
                if len(homes) == 2: self.assertIn(op, ('read', 'ocr'), f'"{op}" means two things'); self.assertRegex(swift['Page.swift'], rf'case "{op}" where mode != \.reader')
        for c in (self.page, self.librarian): self.assertEqual(len(c), len(set(c)))
    def test_the_web_app_answers_the_same_requests(self):
        table = site['site'][site['site'].index('const answers = {'):site['site'].index('window.WEB = {')] + site['library'][site['library'].index("folders: async"):]
        for name in ('app.js', 'folders.js'):
            for op in set(re.findall(r"\bmac\('([\w-]+)'", js[name])) - ONLY_MAC:
                self.assertRegex(table, rf"(?m)[\s{{'](?:{op})'?(?:: |\()", f'{name} asks for "{op}", but the web app has no answer')
    def test_every_message_is_heard(self):
        hb = js['app.js'][js['app.js'].index('const HB = {'):]
        for name, code in swift.items():
            for m in set(re.findall(r'\btell\("(\w+)"', code)):
                self.assertRegex(js['reader.js'] if m == 'look' else hb, rf'\b{m}\b\s*[(:}}]', f'{name} sends "{m}", but the page does not listen')

if __name__ == '__main__': unittest.main()

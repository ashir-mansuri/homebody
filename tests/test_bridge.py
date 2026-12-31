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

class Bridge(unittest.TestCase):
    page = cases(swift['Page.swift']); librarian = cases(swift['Librarian.swift'])
    def test_every_request_has_one_answer(self):
        for name in ('app.js', 'folders.js', 'ai.js', 'reader.js'):
            for op in set(re.findall(r"\bmac\('([\w-]+)'", js[name])):
                homes = [n for n, c in (('Page.swift', self.page), ('Librarian.swift', self.librarian)) if op in c]
                self.assertTrue(homes, f'{name} asks for "{op}", but the Mac app has no answer')
                # Page.swift answers first. Only these two are passed on, and only for the reading page.
                if len(homes) == 2: self.assertIn(op, ('read', 'ocr'), f'"{op}" means two things'); self.assertRegex(swift['Page.swift'], rf'case "{op}" where mode != \.reader')
        for c in (self.page, self.librarian): self.assertEqual(len(c), len(set(c)))
    def test_every_message_is_heard(self):
        hb = js['app.js'][js['app.js'].index('const HB = {'):]
        for name, code in swift.items():
            for m in set(re.findall(r'\btell\("(\w+)"', code)):
                self.assertRegex(js['reader.js'] if m == 'look' else hb, rf'\b{m}\b\s*[(:}}]', f'{name} sends "{m}", but the page does not listen')

if __name__ == '__main__': unittest.main()

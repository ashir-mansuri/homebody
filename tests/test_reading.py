"""Reading files: every number is compared with the one Python works out from the same data."""
import json, unittest
from harness import *
import samples

class Reading(unittest.TestCase):
    @classmethod
    def setUpClass(c):
        c.rows = samples.make()
        c.p = sync_playwright().start()
        c.pg, c.mac, c.b = session(c.p, 9)  # no engine needed
    @classmethod
    def tearDownClass(c): c.b.close(); c.p.stop()
    def read(self, name):
        data = base64.b64encode((SAMPLES / name).read_bytes()).decode()
        return self.pg.evaluate("""async ([name, data]) => { const b = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
            return Read.file(new File([b], name), async (f) => { const d = await new Promise((ok) => { const r = new FileReader(); r.onload = () => ok(r.result.split(',')[1]); r.readAsDataURL(f); }); return webkit.messageHandlers.mac.postMessage({ op: 'read', kind: 'pdf', data: d }); }); }""", [name, data])

    def test_excel(self):
        f = self.read('purchases.xlsx'); facts = f['facts']; text = '\n'.join(p['text'] for p in f['parts'])
        qty, amount = sum(r[4] for r in self.rows), sum(r[5] for r in self.rows)
        self.assertIn('Sheet "Purchases": 240 rows. Columns: PO No, Date, Supplier, Item, Qty, Amount EUR.', facts)
        self.assertIn(f'Qty: total {qty:,}, average {qty / 240:,.2f}'.rstrip('0'), facts)
        self.assertIn(f'Amount EUR: total {amount:,.2f}'.rstrip('0').rstrip('.'), facts)
        self.assertNotIn('PO No: total', facts)
        for s in ('Nordlicht GmbH', 'Sagar Exports'):
            want = f"{sum(r[5] for r in self.rows if r[2] == s):,.2f}".rstrip('0').rstrip('.')
            self.assertRegex(facts, rf'Amount EUR by Supplier: .*{s} {want}')
        self.assertIn('Above the table: Purchases 2026', facts)
        self.assertIn('4500 | 2026-01-05 | Nordlicht GmbH', text)
        self.assertIn('Row: PO No | Date | Supplier', f['parts'][3]['text'])  # each passage repeats the header
        self.assertIn('2026-03-01 14:30', text); self.assertIn('TRUE', text)
        for r in self.rows: self.assertIn(f'{r[0]} | {r[1]} | {r[2]} | {r[3]} | {r[4]} | {r[5]:g}', text)

    def test_csv(self):
        f = self.read('stock.csv'); t = f['parts'][0]['text']
        self.assertIn('0042 | Mat, blue | 120 | 1204.5', t); self.assertIn('Rope "pro" | 35 | 900', t); self.assertIn('Band | -5 | 12.25', t)
        self.assertIn('On hand: total 150', f['facts'])

    def test_word(self):
        t = self.read('lease.docx')['parts'][0]['text']
        self.assertIn('1,850 dollars', t); self.assertIn('Notice | 60 days', t); self.assertIn('ગુજરાતી લખાણ', t)

    def test_slides_in_order(self):
        f = self.read('deck.pptx'); self.assertEqual([p['at'] for p in f['parts']], [f'slide {i}' for i in range(1, 12)])

    def test_pdf_search_finds_the_right_page(self):
        f = self.read('handbook.pdf'); self.assertEqual(f['facts'], '30 pages.')
        for q in ('When are the forklift batteries watered?', 'which crew waters batteries'):
            best = self.pg.evaluate('([f, q]) => f.parts[Read.rank(f.parts, q)[0].i].at', [f, q]); self.assertEqual(best, 'page 17')

    def test_split_loses_nothing(self):
        words = ' '.join(f'word{i}.' if i % 9 == 0 else f'word{i}' for i in range(4000))
        parts = self.pg.evaluate("(t) => Read.split([{ at: '', text: t }]).map((p) => p.text)", words)
        joined = ' '.join(parts)
        for i in range(4000): self.assertRegex(joined, rf'\bword{i}\b')

    def test_refuses_what_it_cannot_read(self):
        for name, why in (('old.xls', 'Save it as .xlsx'), ('x.pages', 'Export it as a PDF'), ('x.bin', "can't read"), ('x.docx', 'damaged')):
            r = self.pg.evaluate("([n]) => Read.file(new File([new Uint8Array([1, 0, 0, 2])], n)).then(() => 'read', (e) => e.message)", [name]); self.assertIn(why, r)

    def test_markdown(self):
        html = lambda s: self.pg.evaluate('(s) => Md.html(s)', s)
        self.assertEqual(html('**a** _b_ `c<d` ~~e~~'), '<p><strong>a</strong> <em>b</em> <code>c&lt;d</code> <del>e</del></p>')
        self.assertEqual(html('- a\n  - b\n- c'), '<ul><li>a<ul><li>b</li></ul></li><li>c</li></ul>')
        self.assertEqual(html('3. a\n4. b'), '<ol start="3"><li>a</li><li>b</li></ol>')
        self.assertIn('<td class="right">2</td>', html('| x | n |\n|---|--:|\n| a | 2 |'))
        self.assertIn('<pre><code>if a &lt; b:\n    c()</code></pre>', html('```py\nif a < b:\n    c()\n```'))
        self.assertIn('snake_case_name and 2*3*4', html('snake_case_name and 2*3*4'))
        self.assertIn('<h3>T</h3><p>x</p>', html('# T\nx'))
        self.assertIn('<li>a<br>more</li>', html('1. a\n   more\n2. b'))
        for bad in ('<img src=x onerror=alert(1)>', '[x](javascript:alert(1))', '<script>1</script>', '[a](https://x.y/"onmouseover="z)', '`<b>`', '```\n<b>\n```', '| <b> |\n|---|\n| <i> |'):
            out = html(bad)
            self.assertNotRegex(out, r'<(img|script|b|i)\b'); self.assertNotIn('href="javascript', out); self.assertNotRegex(out, r'<a[^>]*\sonmouse')

if __name__ == '__main__': unittest.main()

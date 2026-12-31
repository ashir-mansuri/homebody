"""Makes the sample files the tests read."""
import pathlib, random
from openpyxl import Workbook
from openpyxl.styles import Font
import datetime as dt
OUT = pathlib.Path(__file__).parent / 'samples'

def make():
    OUT.mkdir(exist_ok=True)
    random.seed(7)
    wb = Workbook(); ws = wb.active; ws.title = 'Purchases'
    ws.append(['Purchases 2026', None, None, None, None, None]); ws.append([])
    ws.append(['PO No', 'Date', 'Supplier', 'Item', 'Qty', 'Amount EUR'])
    names = ['Nordlicht GmbH', 'Baltic Parts', 'Rheintal KG', 'Sagar Exports']
    rows = []
    for i in range(240):
        r = [4500 + i, dt.date(2026, 1, 5) + dt.timedelta(days=i), names[i % 4], random.choice(['Dumbbell 5 kg', 'Yoga mat', 'Kettlebell']), random.randint(5, 200), round(random.uniform(80, 4000), 2)]
        rows.append(r); ws.append(r)
    ws.append(['Total', None, None, None, sum(r[4] for r in rows), round(sum(r[5] for r in rows), 2)])
    for c in ws[3]: c.font = Font(bold=True)
    s2 = wb.create_sheet('Notes'); s2.append(['Key', 'Value']); s2.append(['Owner', 'Meera']); s2.append(['Paid?', True]); s2.append(['When', dt.datetime(2026, 3, 1, 14, 30)])
    wb.save(OUT / 'purchases.xlsx')
    import docx
    d = docx.Document(); d.add_heading('Lease agreement', 1)
    d.add_paragraph('The tenant pays 1,850 dollars on the first day of each month.')
    t = d.add_table(rows=2, cols=2); t.cell(0, 0).text = 'Deposit'; t.cell(0, 1).text = '1,850'; t.cell(1, 0).text = 'Notice'; t.cell(1, 1).text = '60 days'
    d.add_paragraph('ગુજરાતી લખાણ પણ વાંચી શકાય છે.'); d.save(OUT / 'lease.docx')
    from pptx import Presentation
    p = Presentation()
    for i in range(1, 12):
        s = p.slides.add_slide(p.slide_layouts[1]); s.shapes.title.text = f'Slide {i} title'; s.placeholders[1].text = f'Point {i}: lead time is {i * 3} days'
    p.save(OUT / 'deck.pptx')
    (OUT / 'stock.csv').write_text('\ufeffSKU;Name;"On hand";Price\n0042;"Mat, blue";120;"1,204.50"\n0043;"Rope ""pro""";35;₹ 900\n0044;Band;(5);12.25\n', encoding='utf-8')
    from reportlab.lib.pagesizes import A4
    from reportlab.platypus import SimpleDocTemplate, Paragraph, PageBreak
    from reportlab.lib.styles import getSampleStyleSheet
    st = getSampleStyleSheet(); flow = []
    topics = ['packing', 'palletising', 'labelling', 'customs papers', 'insurance', 'claims', 'storage', 'invoicing', 'returns', 'training']
    for n in range(1, 31):
        flow.append(Paragraph(f'Section {n}: {topics[n % 10]}', st['Heading2']))
        for k in range(6): flow.append(Paragraph(f'The {topics[n % 10]} team follows step {k + 1} of the handbook and writes the result in the daily log before the shift ends. Supervisors check the log each week and report anything unusual to the site manager.', st['BodyText']))
        if n == 17: flow.append(Paragraph('Forklift batteries must be watered every Thursday by the night crew, using distilled water only.', st['BodyText']))
        flow.append(PageBreak())
    SimpleDocTemplate(str(OUT / 'handbook.pdf'), pagesize=A4).build(flow)
    return rows
if __name__ == '__main__': make()

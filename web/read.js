// Turns files into text the AI can use. No libraries: Office files are zip archives of XML.
const Read = (() => {
  const decode = (bytes) => new TextDecoder().decode(bytes);
  const squash = (s) => s.replace(/\s+/g, ' ').trim();

  // ---------- zip ----------
  async function unzip(buffer) {
    const v = new DataView(buffer), all = new Uint8Array(buffer);
    let end = buffer.byteLength - 22;
    while (end >= 0 && v.getUint32(end, true) !== 0x06054b50) end--;
    if (end < 0) throw new Error('This file is damaged or password protected.');
    const entries = new Map();
    let at = v.getUint32(end + 16, true);
    for (let i = v.getUint16(end + 10, true); i > 0; i--) {
      const nameLen = v.getUint16(at + 28, true);
      entries.set(decode(all.subarray(at + 46, at + 46 + nameLen)), {
        method: v.getUint16(at + 10, true), size: v.getUint32(at + 20, true), start: v.getUint32(at + 42, true),
      });
      at += 46 + nameLen + v.getUint16(at + 30, true) + v.getUint16(at + 32, true);
    }
    const text = async (name) => {
      const e = entries.get(name);
      if (!e) return null;
      const from = e.start + 30 + v.getUint16(e.start + 26, true) + v.getUint16(e.start + 28, true);
      const raw = all.subarray(from, from + e.size);
      if (e.method === 0) return decode(raw);
      return new Response(new Blob([raw]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).text();
    };
    return { names: [...entries.keys()], text };
  }
  const xml = (s) => new DOMParser().parseFromString(s, 'application/xml');
  const tags = (node, name) => [...node.getElementsByTagNameNS('*', name)];
  const kids = (node, name) => [...node.children].filter((c) => c.localName === name);

  // ---------- Word ----------
  const wordText = (p) => tags(p, '*').map((n) =>
    n.localName === 't' ? n.textContent : n.localName === 'tab' && n.parentNode.localName === 'r' ? '\t' : n.localName === 'br' ? '\n' : '').join('');
  async function docx(buffer) {
    const zip = await unzip(buffer);
    const main = await zip.text('word/document.xml');
    if (!main) throw new Error('This Word file has no readable text.');
    const lines = [];
    const walk = (body) => {
      for (const n of body.children) {
        if (n.localName === 'p') lines.push(wordText(n));
        else if (n.localName === 'tbl') for (const r of kids(n, 'tr')) lines.push(kids(r, 'tc').map((c) => squash(tags(c, 'p').map(wordText).join(' '))).join(' | '));
        else if (n.localName === 'sdt') kids(n, 'sdtContent').forEach(walk);
      }
    };
    walk(tags(xml(main), 'body')[0]);
    return [{ at: '', text: lines.join('\n') }];
  }

  // ---------- PowerPoint ----------
  async function pptx(buffer) {
    const zip = await unzip(buffer), num = (n) => +n.match(/(\d+)\.xml$/)[1], out = [];
    for (const name of zip.names.filter((n) => /^ppt\/slides\/slide\d+\.xml$/.test(n)).sort((a, b) => num(a) - num(b))) {
      const paras = tags(xml(await zip.text(name)), 'p').map((p) => tags(p, 't').map((t) => t.textContent).join('')).filter((t) => t.trim());
      out.push({ at: `slide ${num(name)}`, text: paras.join('\n') });
    }
    return out;
  }

  // ---------- Excel ----------
  const colOf = (ref) => [...ref.replace(/\d+/g, '')].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0) - 1;
  const DATE_IDS = new Set([14, 15, 16, 17, 18, 19, 20, 21, 22, 45, 46, 47]);
  function excelDate(serial, from1904) {
    const d = new Date(Math.round((serial + (from1904 ? 1462 : 0) - 25569) * 86400000));
    if (isNaN(d)) return String(serial);
    const iso = d.toISOString();
    return serial % 1 === 0 ? iso.slice(0, 10) : serial < 1 ? iso.slice(11, 16) : `${iso.slice(0, 10)} ${iso.slice(11, 16)}`;
  }
  async function xlsx(buffer) {
    const zip = await unzip(buffer);
    const book = xml(await zip.text('xl/workbook.xml'));
    const links = Object.fromEntries(tags(xml(await zip.text('xl/_rels/workbook.xml.rels')), 'Relationship').map((r) => [r.getAttribute('Id'), r.getAttribute('Target')]));
    const shared = await zip.text('xl/sharedStrings.xml');
    // rPh holds phonetic hints for Japanese text, not cell content
    const strings = shared ? tags(xml(shared), 'si').map((s) => tags(s, 't').filter((t) => t.parentNode.localName !== 'rPh').map((t) => t.textContent).join('')) : [];
    const styleXml = await zip.text('xl/styles.xml'), dateStyle = [];
    if (styleXml) {
      const st = xml(styleXml);
      const custom = Object.fromEntries(tags(st, 'numFmt').map((f) => [f.getAttribute('numFmtId'), f.getAttribute('formatCode')]));
      const xfs = tags(st, 'cellXfs')[0];
      for (const x of xfs ? kids(xfs, 'xf') : []) {
        const id = x.getAttribute('numFmtId');
        const code = (custom[id] || '').replace(/"[^"]*"|\[[^\]]*\]|\\./g, '');
        dateStyle.push(DATE_IDS.has(+id) || /[ymdhs]/i.test(code));
      }
    }
    const from1904 = tags(book, 'workbookPr').some((p) => /^(1|true)$/.test(p.getAttribute('date1904') || ''));
    const sheets = [];
    for (const s of tags(book, 'sheet')) {
      const rid = [...s.attributes].find((a) => a.localName === 'id' && a.name !== 'id')?.value;
      const target = links[rid];
      if (!target) continue;
      const body = await zip.text(target.startsWith('/') ? target.slice(1) : `xl/${target}`);
      if (!body) continue;
      const rows = [];
      for (const r of tags(xml(body), 'row')) {
        const row = [];
        for (const c of kids(r, 'c')) {
          const type = c.getAttribute('t'), v = kids(c, 'v')[0]?.textContent;
          let value = null;
          if (type === 's') value = strings[+v] ?? '';
          else if (type === 'inlineStr') value = tags(c, 't').map((t) => t.textContent).join('');
          else if (type === 'b') value = v === '1' ? 'TRUE' : 'FALSE';
          else if (type === 'str' || type === 'e' || type === 'd') value = v ?? '';
          else if (v != null && v !== '') value = dateStyle[+c.getAttribute('s')] ? excelDate(+v, from1904) : +v;
          const ref = c.getAttribute('r');
          row[ref ? colOf(ref) : row.length] = value;
        }
        const n = +r.getAttribute('r') || rows.length + 1;
        if (row.some((x) => x !== null && x !== undefined && x !== '')) rows.push({ n, cells: Array.from(row, (x) => x ?? '') });
      }
      if (rows.length) sheets.push({ name: s.getAttribute('name'), rows });
    }
    return sheets;
  }

  // ---------- CSV ----------
  function csv(text) {
    const first = text.slice(0, 4000).split('\n')[0];
    const sep = [',', ';', '\t', '|'].sort((a, b) => first.split(b).length - first.split(a).length)[0];
    const rows = [];
    let row = [], cell = '', quoted = false;
    const push = () => { row.push(cell); cell = ''; };
    const line = () => { push(); if (row.some((c) => c.trim())) rows.push({ n: rows.length + 1, cells: row.map(toValue) }); row = []; };
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (quoted) { if (c !== '"') cell += c; else if (text[i + 1] === '"') { cell += '"'; i++; } else quoted = false; }
      else if (c === '"' && !cell) quoted = true;
      else if (c === sep) push();
      else if (c === '\n') line();
      else if (c !== '\r') cell += c;
    }
    if (cell || row.length) line();
    return rows;
  }
  // "1,204.50", "₹ 900" and "(35)" are numbers. "0042" and phone numbers are not.
  function toValue(s) {
    const t = s.trim();
    const m = t.match(/^(\()?\s*[₹$€£]?\s*(-?)\s*[₹$€£]?\s*(\d{1,3}(?:,\d{2,3})+|\d{1,15})(\.\d+)?\s*(\))?$/);
    if (!m || /^0\d/.test(m[3])) return t;
    const n = +(m[3].replace(/,/g, '') + (m[4] || ''));
    return m[1] && m[5] || m[2] ? -n : n;
  }

  // ---------- tables: Homebody does the sums, not the AI ----------
  const tidy = (n) => +n.toFixed(4);
  const show = (n) => tidy(n).toLocaleString('en-US', { maximumFractionDigits: 2 });
  const cellText = (c) => (typeof c === 'number' ? String(tidy(c)) : String(c).replace(/\s*\n\s*/g, ' ').trim());
  const NOT_A_QUANTITY = /\b(id|no|nr|code|sku|year|phone|mobile|zip|pin|postcode|serial)\b|number|#/i;

  function table(name, rows) {
    // The header is the first of the top rows that is mostly filled and mostly words
    const width = Math.max(...rows.map((r) => r.cells.length));
    const words = (r) => r.cells.filter((c) => typeof c === 'string' && c.trim()).length;
    const top = rows.slice(0, 10), best = Math.max(...top.map(words));
    const h = best > 1 ? top.findIndex((r) => words(r) >= best * 0.8) : 0;
    const headed = words(rows[h]) >= rows[h].cells.filter((c) => c !== '').length / 2;
    const head = Array.from({ length: width }, (_, i) => (headed && cellText(rows[h].cells[i] ?? '')) || `Column ${i + 1}`);
    const data = rows.slice(headed ? h + 1 : 0);
    const isTotal = (r) => r.cells.some((c) => typeof c === 'string' && /^(grand |sub ?)?total\b/i.test(c.trim()));
    const real = data.filter((r) => !isTotal(r));

    const numeric = [], groups = [];
    for (let i = 0; i < width; i++) {
      const filled = real.map((r) => r.cells[i]).filter((c) => c !== '' && c !== undefined);
      const nums = filled.filter((c) => typeof c === 'number');
      if (nums.length >= 2 && nums.length >= filled.length * 0.8) { if (!NOT_A_QUANTITY.test(head[i])) numeric.push({ i, nums }); }
      else {
        const kinds = new Set(filled.map(cellText));
        if (kinds.size >= 2 && kinds.size <= 15 && filled.length >= kinds.size * 1.5) groups.push({ i, kinds });
      }
    }
    const sums = numeric.slice(0, 12).map(({ i, nums }) => {
      const sum = nums.reduce((a, b) => a + b, 0);
      return `${head[i]}: total ${show(sum)}, average ${show(sum / nums.length)}, lowest ${show(Math.min(...nums))}, highest ${show(Math.max(...nums))}, ${nums.length} values`;
    });
    for (const g of groups.slice(0, 3)) for (const { i } of numeric.slice(0, 3)) {
      const by = new Map();
      for (const r of real) if (typeof r.cells[i] === 'number' && cellText(r.cells[g.i] ?? '')) by.set(cellText(r.cells[g.i]), (by.get(cellText(r.cells[g.i])) || 0) + r.cells[i]);
      sums.push(`${head[i]} by ${head[g.i]}: ` + [...by].sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} ${show(v)}`).join(', '));
    }
    const facts = `Sheet "${name}": ${real.length} rows. Columns: ${head.join(', ')}.` + (sums.length ? `\nWorked out by the app from every row:\n${sums.join('\n')}` : '');
    const above = headed ? rows.slice(0, h).map((r) => r.cells.map(cellText).filter(Boolean).join(' ')).join('\n') : '';
    const line = (r) => `${r.n}: ${Array.from({ length: width }, (_, i) => cellText(r.cells[i] ?? '')).join(' | ')}`;
    const parts = [];
    let buf = [], size = 0, from = 0;
    const flush = () => { if (buf.length) parts.push({ at: `sheet ${name}, rows ${from} to ${buf.at(-1).n}`, text: `Row: ${head.join(' | ')}\n${buf.map(line).join('\n')}` }); buf = []; size = 0; };
    for (const r of data) { if (!buf.length) from = r.n; buf.push(r); size += line(r).length; if (size > 1600) flush(); }
    flush();
    return { facts: above ? `${facts}\nAbove the table: ${above}` : facts, parts };
  }

  // ---------- passages ----------
  // Splits long text near paragraph or sentence ends, with a small overlap so no sentence is lost.
  function split(sections, size = 1600) {
    const out = [];
    for (const { at, text } of sections) {
      const t = text.replace(/\r/g, '').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
      let i = 0;
      while (i < t.length) {
        let j = Math.min(i + size, t.length);
        if (j < t.length) {
          const near = t.slice(i + size * 0.6, j);
          const cut = Math.max(near.lastIndexOf('\n'), near.lastIndexOf('. ') + 1, near.lastIndexOf('। ') + 1);
          if (cut > 0) j = i + Math.floor(size * 0.6) + cut;
        }
        out.push({ at, text: t.slice(i, j).trim() });
        if (j >= t.length) break;
        i = Math.max(j - 120, i + 1);
      }
    }
    return out.filter((p) => p.text);
  }

  // ---------- search (BM25) ----------
  const STOP = new Set('a an and are as at be by did do does for from had has have how i in is it its me my of on or our please show tell that the their there this to was we were what when where which who why will with you your about any can file document page'.split(' '));
  const stem = (w) => (/^[a-z]+$/.test(w) && w.length > 4 ? w.replace(/(ies)$/, 'y').replace(/(ing|ed|es|s)$/, '') : w);
  const terms = (s) => (s.toLowerCase().normalize('NFKC').match(/[\p{L}\p{M}\p{N}]+/gu) || []).filter((w) => !STOP.has(w)).map(stem);
  function rank(passages, question) {
    const q = [...new Set(terms(question))];
    const docs = passages.map((p) => { const m = new Map(); const t = terms(`${p.at} ${p.text}`); t.forEach((w) => m.set(w, (m.get(w) || 0) + 1)); return { m, len: t.length }; });
    const avg = docs.reduce((a, d) => a + d.len, 0) / (docs.length || 1);
    const idf = Object.fromEntries(q.map((w) => { const n = docs.filter((d) => d.m.has(w)).length; return [w, Math.log(1 + (docs.length - n + 0.5) / (n + 0.5))]; }));
    return docs.map((d, i) => ({ i, score: q.reduce((s, w) => { const f = d.m.get(w) || 0; return s + (f ? idf[w] * f * 2.2 / (f + 1.2 * (0.25 + 0.75 * d.len / avg)) : 0); }, 0) })).sort((a, b) => b.score - a.score || a.i - b.i);
  }

  const kindOf = (name) => name.toLowerCase().match(/\.([a-z0-9]+)$/)?.[1] || '';
  const IMAGES = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'heic', 'heif', 'tif', 'tiff', 'bmp']);
  const NATIVE = new Set(['pdf', 'doc', 'rtf', 'odt']); // read by the Mac app, or by the web app's PDF reader

  // file -> { name, facts, parts:[{at,text}] }
  async function file(f, mac) {
    const kind = kindOf(f.name);
    let facts = '', parts;
    if (kind === 'xlsx' || kind === 'xlsm') {
      const sheets = (await xlsx(await f.arrayBuffer())).map((s) => table(s.name, s.rows));
      facts = sheets.map((s) => s.facts).join('\n\n'); parts = sheets.flatMap((s) => s.parts);
    } else if (kind === 'csv' || kind === 'tsv') {
      const rows = csv((await f.text()).replace(/^\uFEFF/, ''));
      if (rows.length) { const t = table(f.name.replace(/\.\w+$/, ''), rows); facts = t.facts; parts = t.parts; } else parts = [];
    } else if (kind === 'docx') parts = split(await docx(await f.arrayBuffer()));
    else if (kind === 'pptx') parts = split(await pptx(await f.arrayBuffer()));
    else if (NATIVE.has(kind)) {
      const sections = await mac(f);
      if (kind === 'pdf') facts = `${sections.length} ${sections.length === 1 ? 'page' : 'pages'}.`;
      parts = split(sections);
    } else if (['xls', 'numbers', 'pages', 'key', 'ppt'].includes(kind)) {
      throw new Error({ xls: 'Save it as .xlsx in Excel first, then add it again.', ppt: 'Save it as .pptx first, then add it again.' }[kind] || 'Export it as a PDF first, then add it again.');
    } else {
      const text = await f.text();
      if (/\u0000/.test(text.slice(0, 2000))) throw new Error("Homebody can't read this type of file.");
      parts = split([{ at: '', text }]);
    }
    if (!parts.length) throw new Error('No readable text was found in this file.');
    return { name: f.name, facts, parts };
  }

  return { STOP, file, rank, split, csv, table, xlsx, docx, pptx, toValue, kindOf, IMAGES };
})();
if (typeof module !== 'undefined') module.exports = Read;

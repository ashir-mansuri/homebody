// The folder search, in its own thread. The same SQLite index as the Mac app (mac/FileIndex.swift).
// It never sees the files themselves, only their names and the text that was read from them.
import { t as start } from './lib/sqlite3.mjs';

const BLOCK = 100000; // each file owns a block of rows in the search table, so its text can be removed quickly
let db;
const run = (sql, bind) => { db.exec({ sql, bind }); };
const rows = (sql, bind) => db.exec({ sql, bind, rowMode: 'object', returnValue: 'resultRows' });
const together = (work) => { run('BEGIN'); try { const r = work(); run('COMMIT'); return r; } catch (e) { run('ROLLBACK'); throw e; } };

async function open() {
  // Only the simple storage is needed; the others would start extra threads
  globalThis.sqlite3ApiConfig = { disable: { vfs: { opfs: true, 'opfs-wl': true } }, debug() {}, log() {}, warn() {} };
  const sqlite = await start();
  // Right after a reload, the page before this one can still hold the file for a moment
  let pool;
  for (let i = 0; !pool; i++) {
    try { pool = await sqlite.installOpfsSAHPoolVfs({ name: 'homebody', directory: '.homebody-search', forceReinitIfPreviouslyFailed: true }); }
    catch (e) { if (i > 24) throw e; await new Promise((r) => setTimeout(r, 200)); }
  }
  db = new pool.OpfsSAHPoolDb('/folders.db');
  run('PRAGMA secure_delete = ON'); // removed text is really gone
  run('CREATE TABLE IF NOT EXISTS folders (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL)');
  // state: 0 waiting to be read, 1 read, 2 could not be read. path is relative to its folder.
  run("CREATE TABLE IF NOT EXISTS files (id INTEGER PRIMARY KEY AUTOINCREMENT, folder INTEGER NOT NULL, path TEXT NOT NULL, size INTEGER, changed REAL, state INTEGER DEFAULT 0, note TEXT DEFAULT '', UNIQUE (folder, path))");
  // M* keeps the vowel signs of Gujarati and Hindi inside their words
  run(`CREATE VIRTUAL TABLE IF NOT EXISTS words USING fts5(text, name, at UNINDEXED, tokenize = "porter unicode61 remove_diacritics 2 categories 'L* N* Co M*'")`);
}

const clear = (id) => run('DELETE FROM words WHERE rowid BETWEEN ? AND ?', [id * BLOCK, (id + 1) * BLOCK - 1]);
const forget = (id) => { clear(id); run('DELETE FROM files WHERE id = ?', [id]); };
const last = (path) => path.slice(path.lastIndexOf('/') + 1);
// "CarInsurance_2026-final.pdf" can be found with "car insurance"
const spoken = (name) => { const out = name.replace(/(\p{Ll})(\p{Lu})/gu, '$1 $2'); return out === name ? name : `${name} ${out}`; };
const named = ({ path, home, ...row }) => ({ ...row, name: last(path), where: [home, path.slice(0, Math.max(0, path.lastIndexOf('/')))].filter(Boolean).join('/') });
// Quotes every word, so nothing a person types can act as a search command
const query = (words, joined) => words.map((w) => w.replace(/"/g, ' ').trim()).filter((w) => /[\p{L}\p{N}]/u.test(w)).map((w) => `"${w}"`).join(joined);
const FILE = 'files.id AS id, files.path AS path, folders.name AS home';

const ops = {
  folders: () => ({
    list: rows('SELECT id, name, (SELECT count(*) FROM files WHERE folder = folders.id AND state = 1) AS read, (SELECT count(*) FROM files WHERE folder = folders.id AND state = 0) AS waiting, (SELECT count(*) FROM files WHERE folder = folders.id AND state = 2) AS skipped FROM folders ORDER BY name'),
    read: rows('SELECT count(*) AS n FROM files WHERE state = 1')[0].n,
  }),
  add({ name }) { run('INSERT INTO folders (name) VALUES (?)', [name]); return rows('SELECT last_insert_rowid() AS id')[0].id; },
  remove({ folder }) { together(() => { for (const f of rows('SELECT id FROM files WHERE folder = ?', [folder])) forget(f.id); run('DELETE FROM folders WHERE id = ?', [folder]); }); },
  // found: every file that is in the folder now, as [path, size, changed]
  scan({ folder, found, largest }) {
    together(() => {
      const known = new Map(rows('SELECT id, path, size, changed FROM files WHERE folder = ?', [folder]).map((r) => [r.path, r]));
      for (const [path, size, changed] of found) {
        const old = known.get(path); known.delete(path);
        if (old && old.size === size && old.changed === changed) continue;
        if (old) forget(old.id);
        const big = size > largest;
        run('INSERT INTO files (folder, path, size, changed, state, note) VALUES (?, ?, ?, ?, ?, ?)', [folder, path, size, changed, big ? 2 : 0, big ? 'This file is too big to read.' : '']);
      }
      for (const gone of known.values()) forget(gone.id);
    });
  },
  // Newest first, so recent papers can be found soonest
  waiting: () => rows('SELECT id, folder, path FROM files WHERE state = 0 ORDER BY changed DESC'),
  store({ id, facts, parts }) {
    together(() => {
      const file = rows('SELECT path FROM files WHERE id = ?', [id])[0];
      if (!file) return; // removed meanwhile
      const name = spoken(last(file.path));
      clear(id);
      // The first row always exists, so a file can be found by its name alone
      [{ at: '', text: facts }, ...parts.slice(0, BLOCK - 2)].forEach((p, i) => { if (!i || p.text) run('INSERT INTO words (rowid, text, name, at) VALUES (?, ?, ?, ?)', [id * BLOCK + i, p.text, name, p.at]); });
      run("UPDATE files SET state = 1, note = '' WHERE id = ?", [id]);
    });
  },
  skip({ id, why }) { run('UPDATE files SET state = 2, note = ? WHERE id = ?', [why, id]); },
  skipped: () => rows(`SELECT ${FILE}, note FROM files JOIN folders ON folders.id = files.folder WHERE state = 2 ORDER BY path LIMIT 300`).map(named),
  file: ({ id }) => rows('SELECT folder, path FROM files WHERE id = ?', [id])[0],
  // Passages that contain any of the words, best first
  find({ words, limit = 20 }) {
    const q = query(words, ' OR ');
    return q ? rows(`SELECT words.rowid AS row, ${FILE}, words.text AS text, words.at AS at FROM words JOIN files ON files.id = words.rowid / ${BLOCK} JOIN folders ON folders.id = files.folder WHERE words MATCH ? ORDER BY bm25(words, 1.0, 2.5) LIMIT ?`, [q, limit]).map(named) : [];
  },
  // Every file that contains all of the words, wherever in the file they are
  'files-with-all'({ words }) {
    let ids = null;
    for (const word of words) {
      const q = query([word], '');
      if (!q) continue;
      const here = new Set(rows(`SELECT DISTINCT rowid / ${BLOCK} AS id FROM words WHERE words MATCH ?`, [q]).map((r) => r.id));
      ids = ids ? ids.filter((i) => here.has(i)) : [...here];
      if (!ids.length) return [];
    }
    return (ids || []).map((id) => rows(`SELECT ${FILE}, changed FROM files JOIN folders ON folders.id = files.folder WHERE files.id = ?`, [id])[0]).sort((a, b) => b.changed - a.changed).map(named);
  },
};

const ready = open();
let line = Promise.resolve(); // one request at a time, in order
self.onmessage = ({ data: { n, op, args } }) => {
  line = line.then(async () => {
    try { await ready; self.postMessage({ n, out: ops[op](args) }); } catch (e) { self.postMessage({ n, error: e.message || String(e) }); }
  });
};

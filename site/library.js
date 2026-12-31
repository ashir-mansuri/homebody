// The folders a person lets Homebody search, in a web browser. Reads new and changed files, and keeps the index up to date.
// Chrome and Edge remember a folder and can look again. Safari and Firefox hand over its files once.
const KINDS = new Set(['pdf', 'docx', 'xlsx', 'xlsm', 'csv', 'tsv', 'pptx', 'txt', 'md']);
const LEAVE_OUT = /^(\.|~\$)|^(node_modules|Library|DerivedData|__pycache__|venv)$|\.(app|photoslibrary|framework|bundle|xcodeproj)$/i;
const LARGEST = 60_000_000; // bytes

export function Library({ store, claim, pages, tell }) {
  const handed = new Map(); // folder id -> Map(path -> File), for folders that were handed over once in this visit
  let worker, calls = new Map(), count = 0;
  async function ask(op, args) {
    if (!worker) {
      if (!(await claim())) throw new Error('Homebody is open in another tab. Search your folders there.');
      worker ??= Object.assign(new Worker(new URL('./search.js', import.meta.url), { type: 'module' }), {
        onmessage: ({ data }) => { const c = calls.get(data.n); calls.delete(data.n); if (data.error) c.no(new Error(data.error)); else c.ok(data.out); },
        onerror: () => { for (const c of calls.values()) c.no(new Error('The folder search could not start in this browser.')); calls.clear(); },
      });
    }
    return new Promise((ok, no) => { calls.set(++count, { ok, no }); worker.postMessage({ n: count, op, args }); });
  }

  const allowed = async (f) => !!f.handle && (await f.handle.queryPermission?.({ mode: 'read' }) ?? 'granted') === 'granted';
  async function state() {
    const [{ list, read }, kept] = [await ask('folders'), new Map((await store.all()).map((f) => [f.id, f]))];
    for (const f of list) {
      const k = kept.get(f.id);
      f.where = '';
      if (k?.handle) f.ask = !(await allowed(k)); else f.fixed = new Date(k?.at || Date.now()).toLocaleDateString('en-GB', { day: 'numeric', month: 'long' });
    }
    return { list, read, done, of };
  }

  // Every file worth reading, as [path, size, changed]. Null when the folder can't be opened now.
  async function walk(f) {
    if (!f.handle) return handed.has(f.id) ? [...handed.get(f.id)].map(([path, file]) => [path, file.size, file.lastModified]) : null;
    if (!(await allowed(f))) return null;
    const out = [];
    const into = async (dir, path) => {
      for await (const [name, h] of dir.entries()) {
        if (LEAVE_OUT.test(name)) continue;
        if (h.kind === 'directory') await into(h, `${path}${name}/`).catch(() => {});
        else if (KINDS.has(Read.kindOf(name))) { const file = await h.getFile().catch(() => null); if (file?.size) out.push([path + name, file.size, file.lastModified]); }
      }
    };
    try { await into(f.handle, ''); } catch { return null; } // moved, or on a disk that is not connected
    return out;
  }
  async function fileOf({ folder, path }) {
    const f = await store.get(folder);
    if (!f?.handle) { const file = handed.get(folder)?.get(path); if (file) return file; throw new Error('This browser only lends Homebody the files once. Open it from your files, or add the folder again.'); }
    if (!(await allowed(f)) && (await f.handle.requestPermission({ mode: 'read' })) !== 'granted') throw new Error('Your browser did not allow it.');
    try {
      const steps = path.split('/'), name = steps.pop();
      let dir = f.handle;
      for (const s of steps) dir = await dir.getDirectoryHandle(s);
      return await (await dir.getFileHandle(name)).getFile();
    } catch { throw new Error('This file was moved or deleted.'); }
  }

  let looking = null, again = false, done = 0, of = 0;
  const look = () => { if (looking) { again = true; return looking; } return looking = read().finally(() => { looking = null; done = of = 0; tell({ done: 0, of: 0 }); }); };
  async function read() {
    do {
      again = false;
      const folders = await store.all();
      if (!folders.length) return;
      for (const f of folders) { const found = await walk(f); if (found) await ask('scan', { folder: f.id, found, largest: LARGEST }); }
      const todo = await ask('waiting');
      of = done + todo.length;
      if (todo.length) tell({ done, of });
      for (const f of todo) {
        try {
          const file = await fileOf(f), { facts, parts } = await Read.file(file, pages);
          await ask('store', { id: f.id, facts, parts });
        } catch (e) { await ask('skip', { id: f.id, why: e.message || String(e) }); }
        tell({ done: ++done, of });
        if (again) break; // folders changed: look again before going on
      }
    } while (again);
  }

  // Safari and Firefox: the files of a folder, handed over once
  const handOver = () => new Promise((ok) => {
    const i = Object.assign(document.createElement('input'), { type: 'file', webkitdirectory: true, multiple: true });
    i.onchange = () => ok([...i.files]); i.addEventListener('cancel', () => ok([])); i.click();
  });
  async function add() {
    if (window.showDirectoryPicker) {
      const handle = await showDirectoryPicker({ id: 'homebody', mode: 'read' }).catch((e) => { if (e.name === 'AbortError') return null; throw e; });
      if (!handle) return state();
      for (const f of await store.all()) if (f.handle && await f.handle.resolve(handle)) { look(); return state(); } // already covered
      const inside = [];
      for (const f of await store.all()) if (f.handle && await handle.resolve(f.handle)) inside.push(f.id); // a bigger folder replaces the smaller ones in it
      await store.put({ id: await ask('add', { name: handle.name }), name: handle.name, handle, at: Date.now() });
      for (const id of inside) await drop(id);
    } else {
      const files = await handOver();
      if (!files.length) return state();
      const name = files[0].webkitRelativePath.split('/')[0] || 'Folder', old = (await store.all()).find((f) => !f.handle && f.name === name);
      const id = old?.id ?? await ask('add', { name });
      handed.set(id, new Map(files.map((f) => [f.webkitRelativePath.split('/').slice(1).join('/'), f]).filter(([p]) => KINDS.has(Read.kindOf(p)) && !p.split('/').some((s) => LEAVE_OUT.test(s)))));
      await store.put({ id, name, at: Date.now() });
    }
    look();
    return state();
  }
  async function drop(id) { await store.delete(id); handed.delete(id); await ask('remove', { folder: id }); }

  return {
    // Without any folder there is nothing to open, and the search thread is not even started
    folders: async () => ((await store.all()).length ? state() : { list: [], read: 0, done: 0, of: 0 }),
    'folder-add': add,
    'folder-remove': async ({ id }) => { await drop(id); if (looking) again = true; return state(); },
    'folder-allow': async ({ id }) => { const f = await store.get(id); await f?.handle?.requestPermission({ mode: 'read' }); look(); return state(); },
    'update-folders': async ({ wait = 0 }) => { await Promise.race([look().catch(() => {}), new Promise((r) => setTimeout(r, wait * 1000))]); return state(); },
    find: (a) => ask('find', a), 'files-with-all': (a) => ask('files-with-all', a), skipped: () => ask('skipped'),
    'open-file': async ({ id }) => {
      const row = await ask('file', { id });
      if (!row) throw new Error('This file is not in your folders any more.');
      const file = await fileOf(row), show = /^(pdf|txt|csv|md)$/.test(Read.kindOf(file.name));
      const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(show && !file.type ? new Blob([file], { type: 'text/plain;charset=utf-8' }) : file), rel: 'noopener' });
      if (show) a.target = '_blank'; else a.download = file.name;
      a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5 * 60000);
    },
  };
}

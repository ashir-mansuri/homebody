// Runs in its own hidden page, so reading thousands of files never slows down the window.
// The Mac app calls look(); this page asks which files are new or changed and reads them one by one.
(() => {
  const mac = (op, args = {}) => window.webkit.messageHandlers.mac.postMessage({ op, ...args });
  const bytes = (b64) => { const s = atob(b64), out = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i); return out; };

  async function read(f) {
    if (Read.IMAGES.has(f.kind)) {
      const text = await mac('ocr', { id: f.id });
      if (!text.trim()) throw new Error('No text was found in this image.');
      return { facts: '', parts: Read.split([{ at: '', text }]) };
    }
    const data = async () => bytes(await mac('bytes', { id: f.id }));
    return Read.file({ name: f.name, arrayBuffer: async () => (await data()).buffer, text: async () => new TextDecoder().decode(await data()) }, () => mac('read', { id: f.id, kind: f.kind }));
  }

  let busy = false, again = false;
  async function look() {
    if (busy) { again = true; return; }
    busy = true;
    do {
      again = false;
      for (const f of await mac('scan')) {
        try { const { facts, parts } = await read(f); await mac('index', { id: f.id, facts, parts }); }
        catch (e) { await mac('index-skip', { id: f.id, why: e.message || String(e) }); }
        if (again) break; // folders changed: look again before going on
      }
    } while (again);
    busy = false;
    mac('look-done');
  }
  window.HB = { look };
})();

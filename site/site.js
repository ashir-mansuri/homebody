// Homebody in a web browser. Does here what the Mac app does there: runs the AI, keeps the chats,
// reads folders and speaks. The interface itself is the same, in web/.
import { Wllama, DOWNLOAD_CONFIG } from './lib/wllama.js';
import { Library } from './library.js';
import { Online, SERVICES } from './online.js';

const here = (path) => new URL(path, import.meta.url).href;
const PHONE = /iPhone|iPad|iPod|Android/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const APPLE_PHONE = PHONE && !/Android/.test(navigator.userAgent);
const INSTALLED = matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;

// Says why, instead of staying on "Opening Homebody" for ever
const fail = (why) => { const p = document.getElementById('waiting'); if (p) p.textContent = why; };
addEventListener('unhandledrejection', () => fail('Homebody could not open. Load the page again. If that does not help, try the newest Chrome or Safari.'));
if (!(await navigator.storage?.getDirectory?.().catch(() => null)) || !navigator.locks) {
  fail('Homebody can’t save the AI in this window. Private windows and older browsers don’t allow it. Open it in a normal window of the newest Chrome or Safari.');
  await new Promise(() => {});
}

// ---------- the AIs that can be downloaded ----------
// Each address names one exact version, so the file can never change
const hub = 'https://huggingface.co/unsloth';
const BRAINS = window.HOMEBODY_BRAINS || {
  small: {
    label: 'Small', bytes: 737504352, about: 'Fastest. For phones, and for short questions.',
    url: `${hub}/Qwen3.5-0.8B-GGUF/resolve/6ab461498e2023f6e3c1baea90a8f0fe38ab64d0/Qwen3.5-0.8B-Q4_K_M.gguf`,
    eyes: `${hub}/Qwen3.5-0.8B-GGUF/resolve/6ab461498e2023f6e3c1baea90a8f0fe38ab64d0/mmproj-F16.gguf`,
  },
  medium: {
    label: 'Medium', bytes: 1949063104, about: 'Good answers at a good speed. For most computers.',
    url: `${hub}/Qwen3.5-2B-GGUF/resolve/f6d5376be1edb4d416d56da11e5397a961aca8ae/Qwen3.5-2B-Q4_K_M.gguf`,
    eyes: `${hub}/Qwen3.5-2B-GGUF/resolve/f6d5376be1edb4d416d56da11e5397a961aca8ae/mmproj-F16.gguf`,
  },
  large: {
    label: 'Large', bytes: 3412000000, about: 'Best answers, but slower. The same AI as in the Mac app.',
    url: `${hub}/Qwen3.5-4B-GGUF/resolve/e87f176479d0855a907a41277aca2f8ee7a09523/Qwen3.5-4B-Q4_K_M.gguf`,
    eyes: `${hub}/Qwen3.5-4B-GGUF/resolve/e87f176479d0855a907a41277aca2f8ee7a09523/mmproj-F16.gguf`,
  },
};
const BEST = PHONE || !BRAINS.medium ? Object.keys(BRAINS)[0] : 'medium';
const gb = (n) => `${(n / 1e9).toFixed(1)} GB`;

// ---------- what is kept in this browser ----------
const opened = new Promise((ok, no) => {
  const r = indexedDB.open('homebody', 1);
  r.onupgradeneeded = () => { r.result.createObjectStore('chats', { keyPath: 'id' }); r.result.createObjectStore('folders', { keyPath: 'id' }); };
  r.onsuccess = () => ok(r.result); r.onerror = () => no(new Error('This browser does not let Homebody save anything. It may be a private window.'));
});
const store = (name) => {
  const go = async (mode, work) => {
    const t = (await opened).transaction(name, mode), r = work(t.objectStore(name));
    return new Promise((ok, no) => { t.oncomplete = () => ok(r?.result); t.onerror = t.onabort = () => no(new Error(t.error?.name === 'QuotaExceededError' ? 'There is no space left for it on this device.' : t.error?.message || 'Saving failed.')); });
  };
  return { all: () => go('readonly', (s) => s.getAll()), get: (id) => go('readonly', (s) => s.get(id)), put: (v) => go('readwrite', (s) => s.put(v)), delete: (id) => go('readwrite', (s) => s.delete(id)) };
};
const chats = store('chats');
const saved = () => { try { return JSON.parse(localStorage.getItem('settings')) || {}; } catch { return {}; } };

// ---------- the AI ----------
DOWNLOAD_CONFIG.savePrefixEvery = DOWNLOAD_CONFIG.partSize; // so a download that is cut off loses little
const quietly = { debug() {}, log() {}, warn() {}, error() {} };
const Engine = (() => {
  let w = null, state = 'waking', loading = null, eyes = false, busy = 0, idle, gpu = null, claiming = null;
  const make = () => {
    const x = new Wllama({ default: here('lib/wllama.wasm') }, { logger: quietly, allowOffline: true });
    x.setCompat({ wasm: here('lib/wllama-compat.wasm') });
    return x;
  };
  const shelf = make().modelManager;
  const chosen = () => { const b = saved().brain; return BRAINS[b] ? b : BEST; };
  const downloaded = async () => {
    const whole = new Set((await shelf.getModels()).map((m) => m.url));
    return Object.keys(BRAINS).filter((b) => whole.has(BRAINS[b].url));
  };
  const set = (s, why) => { state = s; window.HB?.engine({ state: s, why }); };

  // Only one tab at a time holds the AI and the folder index: two would not fit in memory.
  // Both ask at the start, so they share one request.
  const claim = () => (claiming ??= (async () => {
    for (let i = 0; i < 10; i++) {
      if (await new Promise((ok) => { navigator.locks.request('homebody', { ifAvailable: true }, (l) => { ok(!!l); return l ? new Promise(() => {}) : undefined; }); })) return true;
      await new Promise((r) => setTimeout(r, 300)); // a page that is just closing lets go in a moment
    }
    claiming = null;
    return false;
  })());

  async function open(withEyes) {
    set('waking');
    if (w) { await w.exit().catch(() => {}); w = null; }
    const brain = BRAINS[chosen()];
    gpu ??= !!(await navigator.gpu?.requestAdapter().catch(() => null))?.features.has('shader-f16');
    const files = (await Promise.all([brain.url, withEyes && brain.eyes].filter(Boolean).map((u) => shelf.cacheManager.open(u)))).filter(Boolean);
    const load = async (onGpu) => {
      const x = make();
      await x.loadModel(files, { n_ctx: window.BOOT.context, n_parallel: 1, jinja: true, n_ctx_checkpoints: PHONE ? 2 : 6, image_max_tokens: window.BOOT.image, ...(onGpu ? {} : { n_gpu_layers: 0 }) })
        .catch(async (e) => { await x.exit().catch(() => {}); throw e; });
      return x;
    };
    try { w = await load(gpu); } catch (e) { if (!gpu) throw e; console.warn('The graphics chip could not be used.', e); gpu = false; w = await load(false); }
    eyes = withEyes;
    set('awake'); rest();
  }
  // Opens the AI if it is not open yet, or not with the part that looks at images
  async function wake(withEyes = !PHONE) {
    while (loading) await loading.catch(() => {});
    if (w && (eyes || !withEyes)) return;
    loading = open(withEyes || eyes);
    try { await loading; } catch (e) {
      w = null;
      const small = chosen() === Object.keys(BRAINS)[0];
      console.error(e);
      set('off', small ? 'The AI could not start. Close other tabs and apps, then start it again.' : 'The AI could not start. This device may not have enough free memory for it. Try a smaller one in Settings.');
      throw new Error('The AI could not start.');
    } finally { loading = null; }
  }
  function rest() {
    clearTimeout(idle);
    idle = setTimeout(async () => { if (busy || !w) return; const x = w; w = null; eyes = false; await x.exit().catch(() => {}); set('asleep'); }, (PHONE ? 4 : 10) * 60000);
  }
  async function use(withEyes, work) {
    busy++; clearTimeout(idle);
    try { await wake(withEyes); return await work(); } finally { busy--; rest(); }
  }

  async function* chat(body, signal) {
    busy++; clearTimeout(idle);
    try {
      await wake(!PHONE || body.messages.some((m) => Array.isArray(m.content) && m.content.some((c) => c.type === 'image_url')));
      signal?.throwIfAborted();
      yield* await w.createChatCompletion({ ...body, abortSignal: signal });
    } catch (e) {
      if (signal?.aborted || e.name === 'AbortError') throw new DOMException('', 'AbortError');
      if (/exceeds the available context/.test(e.message)) throw Object.assign(new Error(e.message), { kind: 'exceed_context_size_error' });
      if (e.type !== 'inference_error' && w) { const x = w; w = null; eyes = false; x.exit().catch(() => {}); set('off'); throw new Error('The AI stopped. This device may be out of memory.'); }
      throw e;
    } finally { busy--; rest(); }
  }

  async function start() {
    if (!(await claim())) return set('off', 'Homebody is already open in another tab or window. Use that one, or close it and start again here.');
    const have = await downloaded();
    if (!have.length) return set('none');
    if (!have.includes(chosen()) && sessionStorage.getItem('get') === chosen()) return set('none');
    if (!have.includes(chosen())) localStorage.setItem('settings', JSON.stringify({ ...saved(), brain: have[0] }));
    await wake().catch(() => {});
  }

  // ---------- the download ----------
  async function get(id, signal, on) {
    const { url, eyes, bytes } = BRAINS[id];
    navigator.storage?.persist?.().catch(() => {}); // asks the browser not to clear it when space runs low
    const room = await navigator.storage?.estimate?.().catch(() => null);
    if (room?.quota && room.quota - room.usage < bytes * 0.98) {
      const part = (await shelf.cacheManager.list()).filter((f) => [url, eyes].includes(f.metadata.originalURL)).reduce((n, f) => n + f.size, 0);
      if (room.quota - room.usage + part < bytes * 0.98) throw new Error(`There is not enough free space. This AI needs ${gb(bytes)}, and the browser can use ${gb(Math.max(0, room.quota - room.usage))}.`);
    }
    let light = await navigator.wakeLock?.request('screen').catch(() => null); // a sleeping screen stops the download
    const again = async () => { if (document.visibilityState === 'visible') light = await navigator.wakeLock?.request('screen').catch(() => null); };
    document.addEventListener('visibilitychange', again);
    try {
      await shelf.downloadModel({ url, mmprojUrl: eyes }, { signal, progressCallback: on, retries: 8 });
      if (!(await downloaded()).includes(id)) throw new Error('The download did not finish.');
    } catch (e) {
      if (signal.aborted) throw new DOMException('', 'AbortError');
      if (e.name === 'QuotaExceededError' || /space|quota/i.test(e.message)) throw new Error(`There is not enough free space on this device. This AI needs ${gb(bytes)}. Make some room, or choose a smaller one. What is downloaded so far is kept.`);
      throw new Error(navigator.onLine === false || /fetch|network/i.test(e.message) ? 'The connection was lost. What is downloaded so far is kept. Try again to carry on.' : e.message);
    } finally { document.removeEventListener('visibilitychange', again); light?.release().catch(() => {}); }
  }
  async function remove(id) {
    if (id === chosen() && w) { const x = w; w = null; await x.exit().catch(() => {}); }
    const { url, eyes } = BRAINS[id];
    await shelf.cacheManager.deleteMany((f) => [url, eyes].includes(f.metadata.originalURL));
  }
  return { start, chat, get, remove, downloaded, chosen, claim, state: () => state, slow: () => (gpu === false ? `This browser can’t use the graphics chip, so answers are slow.${/Chrome|CriOS/.test(navigator.userAgent) ? '' : ' Try Chrome.'}` : ''), count: (text) => use(false, async () => (await w.tokenize(text)).length), get onGpu() { return gpu; } };
})();

// ---------- PDF files ----------
let pdf;
async function pages(file, note = () => {}) {
  pdf ??= import('./lib/pdf.mjs').then((m) => { m.GlobalWorkerOptions.workerSrc = here('lib/pdf.worker.mjs'); return m; });
  const { getDocument } = await pdf, job = getDocument({ data: await file.arrayBuffer(), isEvalSupported: false, disableFontFace: true, verbosity: 0 });
  try {
    const doc = await job.promise.catch((e) => { throw new Error(e.name === 'PasswordException' ? 'This PDF is locked with a password.' : 'This PDF is damaged and could not be opened.'); }), out = [];
    for (let i = 1; i <= doc.numPages; i++) {
      if (i % 20 === 0) note(`Page ${i} of ${doc.numPages}`);
      const page = await doc.getPage(i);
      out.push({ at: `page ${i}`, text: lines((await page.getTextContent()).items) });
      page.cleanup();
    }
    if (out.reduce((n, p) => n + p.text.trim().length, 0) < 10) throw new Error('This PDF holds pictures of pages, not text. Add a photo or screenshot of the page you need instead.');
    return out;
  } finally { job.destroy(); }
}
// A PDF is a list of placed pieces of text. Pieces on one line belong together, with space where there is a gap.
function lines(items) {
  let out = '', y = null, end = 0;
  for (const t of items) {
    const [, , , , x, at] = t.transform, tall = t.height || 8;
    if (y !== null && t.str && Math.abs(at - y) > tall * 0.6 && !out.endsWith('\n')) out += '\n';
    else if (t.str.trim() && y !== null && x - end > tall * 1.5 && !/\s{2}$/.test(out)) out += '   ';
    out += t.str + (t.hasEOL && !(t.str === '' && out.endsWith('\n')) ? '\n' : '');
    if (t.str) { y = at; end = x + t.width; }
  }
  return out;
}

// ---------- voice, only where the browser can do it without the internet ----------
const Voice = (() => {
  const Hear = window.SpeechRecognition || window.webkitSpeechRecognition, language = navigator.language || 'en-US';
  const offline = { langs: [language], processLocally: true };
  let ear = null, dropped = false;
  const can = Hear?.available ? Hear.available(offline).then((s) => s !== 'unavailable', () => false) : Promise.resolve(false);
  return {
    can,
    async listen() {
      if (!(await can)) throw new Error('This browser can’t turn speech into text offline. Use the microphone on your keyboard instead.');
      if ((await Hear.available(offline)) !== 'available' && !(await Hear.install(offline))) throw new Error('The language for talking could not be downloaded.');
      let text = ''; dropped = false;
      ear = new Hear(); Object.assign(ear, { lang: language, processLocally: true, interimResults: true });
      ear.onresult = (e) => { text = [...e.results].map((r) => r[0].transcript).join(''); window.HB.heard({ text }); };
      ear.onerror = (e) => { if (!['aborted', 'no-speech'].includes(e.error)) { dropped = true; window.HB.heard({ error: e.error === 'not-allowed' ? 'Homebody may not use the microphone. Allow it in the browser’s settings for this site.' : 'Listening stopped. Try again.' }); } };
      ear.onend = () => { ear = null; if (!dropped) window.HB.heard({ text, done: true }); };
      ear.start();
    },
    stop(cancel) { if (cancel && ear) { dropped = true; ear.abort(); window.HB.heard({ text: '', done: true }); } else ear?.stop(); },
    say(text) {
      const lang = /[\u0A80-\u0AFF]/.test(text) ? 'gu' : /[\u0900-\u097F]/.test(text) ? 'hi' : language.slice(0, 2);
      const voices = speechSynthesis.getVoices().filter((v) => v.localService), u = new SpeechSynthesisUtterance(text);
      u.voice = voices.find((v) => v.lang === language && v.lang.startsWith(lang)) || voices.find((v) => v.lang.startsWith(lang)) || null; if (u.voice) u.lang = u.voice.lang;
      u.onend = u.onerror = () => { if (!speechSynthesis.pending && !speechSynthesis.speaking) window.HB.quiet(); };
      speechSynthesis.speak(u);
    },
    hush: () => speechSynthesis.cancel(),
  };
})();

const library = Library({ store: store('folders'), claim: Engine.claim, pages, tell: (m) => window.HB?.library(m) });

// ---------- requests from the interface (the Mac app answers the same ones in Swift) ----------
const answers = {
  list: async () => JSON.stringify((await chats.all()).map((c) => JSON.parse(c.head))),
  load: async ({ id }) => { const c = await chats.get(id); if (!c) throw new Error('This chat is gone.'); return c.json; },
  save: async ({ id, head, json }) => { await chats.put({ id, head, json }); return true; },
  delete: ({ id }) => chats.delete(id),
  search: async ({ text }) => { const t = text.toLowerCase(); return (await chats.all()).filter((c) => { const { title, messages } = JSON.parse(c.json); return `${title}\n${messages.map((m) => m.text).join('\n')}`.toLowerCase().includes(t); }).map((c) => c.id); },
  settings: ({ json }) => { localStorage.setItem('settings', json); return true; },
  look: () => { document.querySelector('meta[name=theme-color]').content = getComputedStyle(document.documentElement).getPropertyValue('--wall').trim(); },
  async info() {
    const have = await Engine.downloaded();
    return { hears: await Voice.can, services: Object.entries(SERVICES).map(([id, s]) => ({ id, label: s.label, on: id === Online.id })), service: { ready: !!Online.key, note: Online.service.note, maker: Online.service.maker, keys: Online.service.keys }, brains: Object.entries(BRAINS).map(([id, b]) => ({ id, label: b.label, about: b.about, size: gb(b.bytes), here: have.includes(id), on: have.includes(id) && id === Engine.chosen() })) };
  },
  brain: ({ id }) => { sessionStorage.setItem('get', id); location.reload(); }, // the page starts again with the other AI, or offers to download it
  'brain-delete': async ({ id }) => { const on = id === Engine.chosen(); await Engine.remove(id); if (on) location.reload(); },
  service: ({ id }) => Online.choose(id), 'key-use': ({ key }) => Online.use(key), 'key-forget': () => Online.forget(),
  restart: () => { (starting = Engine.start()).then(() => window.HB.library({ done: 0, of: 0 })); },
  copy: ({ text }) => navigator.clipboard.writeText(text),
  read: ({ job, kind, file }) => { if (kind === 'pdf') return pages(file, (note) => window.HB.job({ id: job, note })); throw new Error('Save it as .docx or PDF first, then add it again.'); },
  export({ name, text }) {
    const file = new File([text], name, { type: 'text/markdown' });
    if (PHONE && navigator.canShare?.({ files: [file] })) return navigator.share({ files: [file] }).catch(() => {});
    const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(file), download: name }); a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 60000);
  },
  listen: () => Voice.listen(), 'listen-stop': ({ cancel }) => Voice.stop(cancel), say: ({ text }) => Voice.say(text), hush: () => Voice.hush(),
  ...library,
};
window.WEB = {
  mac: async (op, args = {}) => { if (!answers[op]) throw new Error(`Homebody can’t do this in a browser (${op}).`); return answers[op](args); },
  // Only a chat that was started online passes true here
  chat: (body, signal, online) => (online ? Online.chat(body, signal) : Engine.chat(body, signal)),
  count: (text, online) => (online ? Online.count(text) : Engine.count(text)),
  state: async (online) => (online ? (navigator.onLine ? 'awake' : 'off') : Engine.state()),
  slow: Engine.slow, turn,
  online: () => ({ ready: !!Online.key, maker: Online.service.maker, room: Online.service.room }),
};
// The chat on screen went online, or back to this device. The AI here starts only when a chat needs it.
let away = false, starting = null;
async function turn(online) {
  away = online;
  if (online) { document.body.classList.remove('getting'); return; }
  await (starting ??= Engine.start());
  if (!away && Engine.state() === 'none' && document.body.classList.contains('empty')) await offer();
}

// ---------- the first visit, or another AI: the download ----------
async function offer() {
  const have = await Engine.downloaded(), busy = document.querySelector('.get[data-busy]');
  if (away) return;
  if (busy) { document.body.classList.add('getting'); document.querySelector('.home h2').textContent = 'Get the AI'; return; }
  const home = document.querySelector('.home'), old = home.querySelector('.get');
  const start = BRAINS[saved().brain] ? saved().brain : BEST;
  const box = document.createElement('form');
  box.className = 'get';
  box.innerHTML = `
    <p>It downloads once and stays on this device. After that, Homebody works without internet.</p>
    ${APPLE_PHONE && !INSTALLED ? '<p class="first">First add Homebody to your Home Screen: tap Share, then Add to Home Screen. Open it from there, and download the AI there. Otherwise you would need to download it twice.</p>' : ''}
    <fieldset>${Object.entries(BRAINS).map(([id, b]) => `<label><input type="radio" name="brain" value="${id}"${id === start ? ' checked' : ''}><span><b>${b.label}</b>${id === BEST ? '<em>Best for this device</em>' : ''}<small>${b.about}</small></span><small>${gb(b.bytes)}</small></label>`).join('')}</fieldset>
    <button class="go">Download</button>
    <div class="load" hidden><progress max="1" value="0"></progress><p role="status"></p><button type="button">Stop</button></div>
    <p class="oops" role="alert" hidden></p>
    ${have.length ? `<button type="button" class="back">Keep using ${BRAINS[have[0]].label}</button>` : '<button type="button" class="instead">Or use a free online AI now</button>'}`;
  if (old) old.replaceWith(box); else home.append(box);
  document.body.classList.add('getting');
  home.querySelector('h2').textContent = 'Get the AI';
  const $ = (s) => box.querySelector(s), pick = () => new FormData(box).get('brain');
  const label = () => { $('.go').textContent = `Download ${gb(BRAINS[pick()].bytes)}`; };
  label(); box.onchange = label;
  if ($('.instead')) $('.instead').onclick = () => window.HB.online();
  const back = $('.back'); if (back) back.onclick = () => { sessionStorage.removeItem('get'); location.reload(); };
  let abort;
  $('.load button').onclick = () => abort?.abort();
  box.onsubmit = async (e) => {
    e.preventDefault();
    const id = pick(), began = performance.now(); let first = null;
    abort = new AbortController(); box.dataset.busy = '1';
    localStorage.setItem('settings', JSON.stringify({ ...saved(), brain: id })); window.HB.took({ json: JSON.stringify({ brain: id }) });
    $('fieldset').disabled = true; $('.go').hidden = $('.oops').hidden = true; $('.load').hidden = false; $('.load p').textContent = 'Connecting';
    try {
      await Engine.get(id, abort.signal, ({ loaded, total }) => {
        first ??= loaded; total ||= BRAINS[id].bytes;
        const s = (performance.now() - began) / 1000, left = (total - loaded) / ((loaded - first) / s);
        $('progress').value = loaded / total;
        $('.load p').textContent = `${gb(loaded)} of ${gb(total)}.${s > 5 && Number.isFinite(left) ? ` ${left < 90 ? 'About a minute left.' : `About ${Math.round(left / 60)} minutes left.`}` : ''} Keep this page open.`;
      });
      sessionStorage.removeItem('get'); document.body.classList.remove('getting'); box.remove(); starting = null;
      if (!away) window.HB.new(); // the AI starts with the new chat. Someone who is chatting online meanwhile is not interrupted.
    } catch (x) {
      delete box.dataset.busy;
      $('fieldset').disabled = false; $('.go').hidden = false; $('.load').hidden = true;
      if (x.name !== 'AbortError') { $('.oops').hidden = false; $('.oops').textContent = x.message; }
    }
  };
}

// ---------- start ----------
// Once the service worker is there, one more load lets the AI use more than one processor core, and work offline
async function settle() {
  if (!('serviceWorker' in navigator)) return;
  await navigator.serviceWorker.register('sw.js').catch(() => {});
  if (crossOriginIsolated || sessionStorage.getItem('settled')) return;
  const ready = await Promise.race([navigator.serviceWorker.ready, new Promise((r) => setTimeout(r, 15000))]);
  if (!ready) return;
  sessionStorage.setItem('settled', '1'); location.reload(); await new Promise(() => {});
}
const classic = (src) => new Promise((ok, no) => { const s = document.createElement('script'); Object.assign(s, { src, onload: ok, onerror: () => no(new Error(`${src} is missing.`)) }); document.head.append(s); });

await settle();
window.BOOT = { mode: 'main', name: '', context: PHONE ? 4096 : 16384, image: PHONE ? 512 : 1024, settings: saved() };
document.body.classList.add('web');
if (PHONE) document.body.classList.add('phone');
Voice.can.then((yes) => document.body.classList.toggle('no-mic', !yes));
for (const f of ['icons', 'read', 'md', 'ai', 'folders', 'app']) await classic(here(`../web/${f}.js`));
document.getElementById('waiting')?.remove();

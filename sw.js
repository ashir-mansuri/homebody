// Keeps a copy of the page on this device, so Homebody opens without internet.
// The AI itself is not kept here: site/site.js looks after that download.
const SHELF = 'homebody-1';
const PAGE = ['./', 'manifest.webmanifest', 'web/style.css', 'site/site.css', 'site/site.js', 'site/library.js', 'site/online.js', 'site/search.js',
  'web/icons.js', 'web/read.js', 'web/md.js', 'web/ai.js', 'web/folders.js', 'web/app.js',
  'site/icon-192.png', 'site/icon-180.png', 'site/lib/wllama.js', 'site/lib/sqlite3.mjs', 'site/lib/sqlite3.wasm', 'site/lib/pdf.mjs', 'site/lib/pdf.worker.mjs'];
// Change this together with SHELF when a file in site/lib is replaced
const FIXED = /\/site\/lib\//;

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(SHELF).then((c) => c.addAll(PAGE.map((u) => new Request(u, { cache: 'reload' })))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil((async () => { for (const k of await caches.keys()) if (k.startsWith('homebody-') && k !== SHELF) await caches.delete(k); await self.clients.claim(); })());
});

// These two headers let the AI use more than one processor core. GitHub Pages can't send them, so they are added here.
function sealed(r) {
  if (!r || r.type === 'opaque' || r.status === 0) return r;
  const headers = new Headers(r.headers);
  headers.set('Cross-Origin-Opener-Policy', 'same-origin');
  headers.set('Cross-Origin-Embedder-Policy', 'require-corp');
  headers.set('Cross-Origin-Resource-Policy', 'same-origin');
  return new Response(r.body, { status: r.status, statusText: r.statusText, headers });
}
const home = (url) => [self.registration.scope, `${self.registration.scope}index.html`].includes(url.origin + url.pathname);
const mine = new Set(PAGE.map((u) => new URL(u, self.registration.scope).pathname));
async function answer(request) {
  const shelf = await caches.open(SHELF), url = new URL(request.url), key = home(url) ? './' : url.origin + url.pathname;
  const kept = () => shelf.match(key);
  if (FIXED.test(url.pathname)) { const have = await kept(); if (have) return sealed(have); }
  // The newest page when there is internet, the kept one when there is not or when it is slow
  const fresh = fetch(home(url) ? url.href : request, { cache: 'no-cache' }).then(async (r) => { if (r.ok) await shelf.put(key, r.clone()); return r; });
  fresh.catch(() => {});
  const slow = FIXED.test(url.pathname) ? new Promise(() => {}) : new Promise((r) => setTimeout(r, 3000)).then(kept).then((r) => r || new Promise(() => {}));
  try { const r = await Promise.race([fresh, slow]); return sealed(r.ok ? r : (await kept()) || r); } catch (e) { const have = await kept(); if (have) return sealed(have); throw e; }
}
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== self.location.origin || !(home(url) || mine.has(url.pathname) || FIXED.test(url.pathname))) return;
  e.respondWith(answer(e.request));
});

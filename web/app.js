(() => {
const QUICK = window.BOOT.mode === 'quick';
const $ = (s, el = document) => el.querySelector(s);
const el = (html) => { const t = document.createElement('template'); t.innerHTML = html.trim(); return t.content.firstElementChild; };
const icon = (n) => `<svg class="i" aria-hidden="true"><use href="#i-${n}"/></svg>`;
const esc = Md.esc;
const panes = '<i></i><i></i><i></i><i></i>';
const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);

let settings = { look: 'night', about: '', voice: '', aloud: true, shortcut: 'alt+shift+space', think: false, brain: 'quick', folders: false, images: false, ...window.BOOT.settings };
let index = [];             // [{ id, title, at }]
let chat = fresh();
let pending = [];           // files and images waiting in the composer
let run = null;             // the answer being written: { abort, chat, msg }
let library = { list: [], read: 0, done: 0, of: 0 }; // the folders Homebody may search
let firstLook;              // done when the folders are known, just after the start
let lamp = 'waking';
let hearing = false, spoken = false, talking = null;

// A chat is online from its first message, or never. So nothing from a chat on this device can go out later.
function fresh() { return { id: newId(), title: '', at: Date.now(), files: [], messages: [], from: 0, ...(Web && settings.online && Web.online().ready ? { online: true } : {}) }; }

// ---------- frame ----------
const COMPOSER = `
  <form class="composer" autocomplete="off">
    <div class="tray" hidden></div>
    ${QUICK ? `<span class="window small" aria-hidden="true">${panes}</span>` : ''}
    <textarea rows="1" aria-label="Your question" placeholder="${QUICK ? 'Ask Homebody' : 'Ask, or drop a file here'}"></textarea>
    <div class="tools">
      <button type="button" data-do="attach" title="Add a file or image" aria-label="Add a file or image">${icon('plus')}</button>
      <button type="button" class="pill" data-do="use-folders" aria-pressed="false" title="Search your folders for each question">${icon('folder')}<span><i>My </i>folders</span></button>
      ${Web ? `<button type="button" class="pill" data-do="online" aria-pressed="false" title="Use a stronger AI over the internet">${icon('globe')}<span>Online</span></button>` : ''}
      <button type="button" class="pill" data-do="think" aria-pressed="false" title="Slower, but better for hard questions">${icon('think')}<span>Think<i> longer</i></span></button>
      <span class="gap"></span>
      <button type="button" data-do="mic" title="Talk (⌘D)" aria-label="Talk">${icon('mic')}</button>
      <button type="submit" class="send" aria-label="Send">${icon('send')}</button>
    </div>
    <input type="file" multiple hidden>
  </form>`;

$('#app').outerHTML = QUICK ? `
  <main id="app" class="quick">
    ${COMPOSER}
    <div class="scroll" hidden><div class="thread"></div></div>
    <footer hidden><button data-do="open-main">${icon('open')}Continue in the window</button><span class="gap"></span><button data-do="copy-last">${icon('copy')}Copy</button></footer>
  </main>` : `
  <div id="app">
    <nav class="side" aria-label="Chats">
      <button class="row new" data-do="new">${icon('new')}<span>New chat</span></button>
      <label class="row find">${icon('search')}<input type="search" placeholder="Search chats" aria-label="Search chats"></label>
      <div class="chats"></div>
      <button class="row" data-do="folders">${icon('folder')}<span>Folders</span><small class="count"></small></button>
      <button class="row foot" data-do="settings">${icon('gear')}<span>Settings</span></button>
    </nav>
    <main>
      <header>${Web ? `<button data-do="side" class="ghost menu" title="Chats" aria-label="Chats">${icon('menu')}</button>` : ''}<h1></h1><button data-do="export" class="ghost" title="Save this chat as a file" aria-label="Save this chat as a file" hidden>${icon('save')}</button></header>
      <div class="scroll"><div class="thread"></div></div>
      <section class="home">
        <div class="scene" aria-hidden="true"><div class="window">${panes}</div><svg class="spill" viewBox="0 0 300 120"><defs><linearGradient id="fade" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-opacity="1"/><stop offset="1" stop-opacity="0"/></linearGradient><filter id="soft" x="-5%" width="110%"><feGaussianBlur stdDeviation="1.3"/></filter></defs><path d="M146.0 2L69.1 2L51.5 42L145.1 42zM154.0 2L230.9 2L248.5 42L154.9 42zM144.9 50L48.0 50L20.7 112L143.5 112zM155.1 50L252.0 50L279.3 112L156.5 112z" fill="url(#fade)" filter="url(#soft)"/></svg></div>
        <h2></h2>
        <div class="starts">
          <button data-do="start-find">${icon('folder')}Find in my folders</button>
          <button data-do="start-file">${icon('file')}Ask about a file</button>
          <button data-do="start-image">${icon('image')}Explain an image</button>
          <button data-do="start-write">${icon('edit')}Write something</button>
          <button data-do="mic">${icon('mic')}Talk</button>
        </div>
      </section>
      <div class="dock"><button class="latest" data-do="latest" aria-label="Go to the latest message" hidden>${icon('down')}</button>${COMPOSER}<p class="status" role="status"></p></div>
    </main>
    ${Web ? '<div class="scrim" data-do="side"></div>' : ''}<div class="drop" hidden><p>Drop to add</p></div>
    <div class="toasts" role="status"></div>
    <dialog class="settings"></dialog>
    <dialog class="settings folders"></dialog>
  </div>`;

const input = $('textarea'), form = $('.composer'), picker = $('input[type=file]'), thread = $('.thread'), scroller = $('.scroll');

// ---------- the lamp: one light that shows what the AI is doing ----------
let lowPower = !!window.BOOT.lowPower;
const LAMP_TEXT = { waking: 'Waking up the AI', awake: `Runs on ${HERE}. Nothing you type leaves it.`, asleep: 'Resting to free up memory. It wakes when you ask.', off: 'The AI has stopped.', none: 'There is no AI on this device yet. <button data-do="get-ai">Get it</button>' };
function setLamp(s) {
  lamp = s;
  document.body.dataset.lamp = run ? 'busy' : s;
  const st = $('.status');
  if (st && !hearing) st.innerHTML = chat.online ? (s === 'off' ? 'There is no internet. Turn Online off to use the AI on this device.' : `Online. What you write and add here goes to ${esc(Web.online().maker)}.`) : s === 'off' ? `${LAMP_TEXT.off} <button data-do="restart">Start it again</button>` : s === 'awake' && lowPower ? 'Low Power Mode is on, so answers are slower.' : s === 'awake' && Web?.slow() ? Web.slow() : LAMP_TEXT[s];
}
// Right after the app opens, the engine does not answer at all yet. That is waking up too.
async function awake(aborted = () => false, online = false) {
  if (online) return;
  while (!aborted()) {
    const s = await Ai.state();
    if (s === 'awake' || s === 'asleep' || (s === 'off' && lamp === 'off')) return;
    await new Promise((r) => setTimeout(r, 400));
  }
  throw new DOMException('', 'AbortError');
}
let timer;
async function watch() {
  clearTimeout(timer);
  const s = await Ai.state(chat.online);
  if (!run) setLamp(s === 'off' && lamp === 'waking' ? 'waking' : s);
  timer = setTimeout(watch, lamp === 'waking' ? 700 : 15000);
}

// ---------- composer ----------
function grow() { input.style.height = 'auto'; input.style.height = `${Math.min(input.scrollHeight, QUICK ? 120 : 220)}px`; sync(); }
function sync() {
  const b = $('.send');
  const idle = !input.value.trim() && !pending.length;
  b.innerHTML = icon(run ? 'stop' : 'send');
  b.setAttribute('aria-label', run ? 'Stop' : 'Send');
  b.disabled = !run && (idle || pending.some((p) => p.busy));
  $('[data-do=think]').setAttribute('aria-pressed', settings.think);
  $('[data-do=use-folders]').setAttribute('aria-pressed', searching());
  $('[data-do=online]')?.setAttribute('aria-pressed', !!chat.online);
  $('[data-do=mic]', form).classList.toggle('on', hearing);
  const tray = $('.tray');
  tray.hidden = !pending.length;
  tray.replaceChildren(...pending.map((p) => {
    const c = el(p.url ? `<span class="chip pic"><img src="${p.url}" alt="${esc(p.name)}"></span>` : `<span class="chip${p.busy ? ' busy' : ''}">${icon('file')}<span>${esc(p.name)}</span>${p.busy ? `<small>${esc(p.busy)}</small>` : ''}</span>`);
    const x = el(`<button type="button" aria-label="Remove ${esc(p.name)}">${icon('x')}</button>`);
    x.onclick = () => { pending = pending.filter((q) => q !== p); sync(); };
    c.append(x); return c;
  }));
  if (QUICK) fit();
}

const base64 = (blob) => new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(r.result.split(',')[1]); r.onerror = () => no(new Error('This file could not be opened.')); r.readAsDataURL(blob); });

async function addImage(file) {
  const src = URL.createObjectURL(file);
  const p = { name: file.name || 'Image', busy: 'Opening' };
  pending.push(p); sync();
  try {
    const img = new Image(); img.src = src; await img.decode();
    // Large enough to read a full-screen screenshot, small enough to stay quick
    const k = Math.min(1, 1600 / Math.max(img.naturalWidth, img.naturalHeight));
    const c = Object.assign(document.createElement('canvas'), { width: Math.max(1, Math.round(img.naturalWidth * k)), height: Math.max(1, Math.round(img.naturalHeight * k)) });
    const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(img, 0, 0, c.width, c.height);
    p.url = c.toDataURL('image/jpeg', 0.88);
    // The Mac's own text reader helps with small print
    p.text = Web ? '' : (await mac('ocr', { data: await base64(file) }).catch(() => '')) || '';
    p.busy = '';
  } catch { drop(p, 'This image could not be opened.'); }
  finally { URL.revokeObjectURL(src); }
  sync();
}
function drop(p, why) { pending = pending.filter((q) => q !== p); toast(`${p.name}: ${why}`); }

async function add(files) {
  for (const f of files) {
    const kind = Read.kindOf(f.name || '');
    if (Read.IMAGES.has(kind) || (f.type || '').startsWith('image/')) { await addImage(f); continue; }
    const p = { name: f.name, busy: 'Reading' };
    pending.push(p); sync();
    try {
      p.file = await Read.file(f, async (native) => {
        p.job = newId(); jobs.set(p.job, (t) => { p.busy = t; sync(); });
        try { return await mac('read', { job: p.job, kind, ...(Web ? { file: native } : { data: await base64(native) }) }); } finally { jobs.delete(p.job); }
      });
      // Two files with one name need telling apart
      for (let n = 2, name = f.name; chat.files.some((c) => c.name === p.file.name) || pending.some((q) => q !== p && q.file?.name === p.file.name); n++) p.file.name = p.name = `${name} (${n})`;
      p.busy = '';
    } catch (e) { drop(p, e.message || String(e)); }
    sync();
  }
  input.focus();
}
const jobs = new Map();

const shorten = (s, n) => (s.length <= n ? s : `${s.slice(0, n).replace(/\s+\S*$/, '')}…`);

// ---------- asking ----------
async function send({ text = input.value.trim(), bySpeech = false } = {}) {
  if (run || pending.some((p) => p.busy)) return;
  if (lamp === 'none') { toast('Download the AI first. It takes a few minutes, once.'); return; }
  const files = pending.filter((p) => p.file).map((p) => p.file), images = pending.filter((p) => p.url).map(({ name, url, text }) => ({ name, url, text }));
  if (!text && !files.length && !images.length) return;
  text ||= files.length ? `Summarise ${files.length > 1 ? 'these files' : 'this file'}: what it is, the main points, and anything I need to do.` : 'What does this show?';
  if (text.length > 8000) { files.push({ name: `Pasted text${chat.files.length ? ` ${chat.files.length + 1}` : ''}`, facts: '', parts: Read.split([{ at: '', text }]) }); text = 'Read the pasted text. If it asks for something, do it. If not, summarise it.'; }
  pending = []; input.value = ''; hush();
  if (QUICK && chat.messages.length && Date.now() - chat.at > 30 * 60000) reset();
  chat.files.push(...files);
  chat.title ||= shorten(text.replace(/\s+/g, ' '), 60);
  const q = { role: 'user', text, files: files.map((f) => f.name), images };
  chat.messages.push(q);
  spoken = bySpeech && settings.aloud;
  await answer(q);
}

// What the AI has already read, so follow-up questions only add what is new
function seenFiles(chat) {
  const seen = new Map();
  for (const m of chat.messages.slice(chat.from)) for (const r of m.read || []) if (r.use.length) seen.set(r.name, new Set([...(seen.get(r.name) || []), ...r.use]));
  return seen;
}
const content = (m) => (m.role === 'assistant' ? m.text : m.images?.length
  ? [...m.images.map((i) => ({ type: 'image_url', image_url: { url: i.url } })), { type: 'text', text: `${m.images.filter((i) => i.text?.length > 40).map((i) => `Text found in the image by the text reader (it can contain mistakes):\n${i.text.slice(0, 3000)}\n\n`).join('')}${m.sent ?? m.text}` }]
  : m.sent ?? m.text);

async function trim(chat) {
  // When the chat outgrows the AI's memory, let go of the oldest part in one bigger step,
  // so the AI does not have to read the chat again for every question.
  const on = chat.online, limit = Ai.limits(on);
  let total = await Ai.count(sys(on), on);
  const costs = [];
  for (const m of chat.messages.slice(0, -1)) costs.push((m.tokens ??= await Ai.count(m.role === 'user' ? (typeof content(m) === 'string' ? content(m) : content(m).at(-1).text) : m.text, on) + (m.images?.length || 0) * limit.image + 8));
  total += costs.slice(chat.from).reduce((a, b) => a + b, 0);
  if (total <= limit.history) return;
  while (chat.from < costs.length - 1 && total > limit.history * 0.6) { total -= costs[chat.from++]; if (chat.from < costs.length - 1 && chat.messages[chat.from].role === 'assistant') total -= costs[chat.from++]; }
}
const sys = (online) => Ai.system(settings.about, online);
const history = (chat, end) => chat.messages.slice(chat.from, end).filter((m) => m.role === 'user' || m.text).map((m) => ({ role: m.role, content: content(m) }));
const searching = () => !chat.online && settings.folders && library.list.length > 0;
const seenPassages = (chat) => new Set(chat.messages.slice(chat.from).flatMap((m) => m.hits?.files.flatMap((f) => f.parts.map((p) => p.row)) || []));

// A small model can miscopy a number. Any longer number in the answer must be written in what it was given.
function strayNumbers(answer, i) {
  const digits = (s) => s.replace(/(\d)[,\s'](?=\d)/g, '$1');
  const given = digits([sys(), ...chat.messages.slice(0, i).map((m) => `${m.sent || ''} ${m.text} ${(m.images || []).map((p) => p.text).join(' ')}`)].join(' '));
  return [...new Set(answer.match(/\d[\d,.]*\d/g) || [])].filter((n) => { const d = digits(n).replace(/\.0+$/, ''); return d.replace(/\D/g, '').length >= 3 && !given.includes(d); }).slice(0, 3);
}

async function answer(q, { wantAll = false } = {}) {
  const mine = chat, online = !!mine.online, a = { role: 'assistant', text: '', think: '' };
  const job = run = { abort: new AbortController(), chat: mine, msg: a, note: online || lamp === 'awake' ? '' : 'Waking up' };
  await save(mine);
  mine.messages.push(a);
  // Drawing stops while the window is on another desktop, so use a plain timer then
  const paint = () => { if (chat !== mine || job.frame) return; const go = () => { job.frame = 0; if (chat === mine && run === job) paintLast(); }; job.frame = document.hidden ? setTimeout(go, 250) : requestAnimationFrame(go); };
  draw(); setLamp(lamp); toEnd(true);
  let sayFrom = 0;
  try {
    await awake(() => job.abort.signal.aborted, online);
    if (q.sent === undefined) {
      let found;
      if (settings.folders && !online) await firstLook;
      if (!online && searching()) {
        job.note = 'Searching your folders'; paint();
        found = await Folders.find({ question: q.text, before: [{ role: 'system', content: sys() }, ...history(mine, -2)], seen: seenPassages(mine), signal: job.abort.signal });
        q.hits = found?.hits;
      }
      const { sent, read } = await Ai.compose({
        found: found?.text, online,
        question: q.text, files: mine.files, seen: seenFiles(mine), wantAll, signal: job.abort.signal,
        step: (name, n, of, share) => { job.note = `Reading ${name}, part ${n} of ${of}`; job.share = (n - 1 + (share || 0)) / of; paint(); },
      });
      q.sent = sent; q.read = read; q.tokens = undefined; job.share = undefined;
    }
    await trim(mine);
    const done = await Ai.ask({
      think: settings.think, signal: job.abort.signal, online,
      messages: [{ role: 'system', content: sys(online) }, ...history(mine, -1)],
      on: (e) => {
        if (e.reading != null) { job.note = e.reading < 1 && (q.read?.length || q.images?.length) ? 'Reading' : 'Thinking'; job.share = e.reading < 1 ? e.reading : undefined; }
        if (e.thinking) { a.think += e.thinking; job.note = 'Thinking'; job.share = undefined; }
        if (e.text) { a.text += e.text; if (spoken) sayFrom = sayReady(a.text, sayFrom); }
        if (lamp !== 'awake' && !!chat.online === online) setLamp('awake');
        paint();
      },
    });
    if (done.finish === 'length') a.cut = true;
    if (!done.text.trim()) a.error = 'The AI finished without an answer. Try again, or ask in other words.';
    if (spoken) sayReady(a.text, sayFrom, true);
  } catch (e) {
    if (e.name === 'AbortError') a.stopped = true;
    else a.error = !online && (await Ai.state()) === 'off' ? 'The AI engine stopped.' : e.message;
    if (e.key) a.key = true;
  }
  run = null; spoken = false; mine.at = Date.now();
  if (a.stopped && !a.text) mine.messages.pop();
  await save(mine);
  if (chat === mine) { draw(); if (!QUICK) toEnd(); }
  setLamp(await Ai.state(chat.online));
}
function stop() { run?.abort.abort(); hush(); }

function askAgain(i, opts) {
  // Drops the answer at i and asks its question again
  if (run) return;
  const q = chat.messages[i - 1];
  chat.messages.length = i;
  if (opts?.wantAll || searching() !== !!q.hits) { q.sent = undefined; q.read = undefined; q.hits = undefined; }
  answer(q, opts);
}
function editQuestion(i) {
  if (run) return;
  const m = chat.messages[i];
  chat.messages.length = i; chat.from = Math.min(chat.from, i);
  pending = [...(m.images || []).map((p) => ({ ...p })), ...m.files.map((n) => { const file = chat.files.find((f) => f.name === n); return { name: n, file }; }).filter((p) => p.file)];
  chat.files = chat.files.filter((f) => !m.files.includes(f.name));
  input.value = m.text; draw(); grow(); input.focus();
}

// ---------- drawing ----------
function readLine(m, i) {
  if (!m.read?.length) return '';
  const partial = m.read.some((r) => !r.whole);
  return `<p class="read">${icon('file')}<span>Read ${m.read.map((r) => (r.whole ? `${r.places === 'the whole file' ? 'all of' : 'the whole of'} <b>${esc(r.name)}</b>${/parts/.test(r.places) ? ', part by part' : ''}` : `${esc(r.places)} of <b>${esc(r.name)}</b>`)).join(', and ')}.</span>${partial && !run ? `<button data-do="whole" data-i="${i}">Read the whole file</button>` : ''}</p>`;
}
function bubble(m, i) {
  if (m.role === 'user') return el(`<article class="you" data-i="${i}">
    ${m.images?.length ? `<div class="pics">${m.images.map((p) => `<img src="${p.url}" alt="${esc(p.name)}">`).join('')}</div>` : ''}
    ${m.files?.length ? `<div class="names">${m.files.map((n) => `<span class="chip">${icon('file')}<span>${esc(n)}</span></span>`).join('')}</div>` : ''}
    <div class="said">${esc(m.text)}</div>
    <div class="acts"><button data-do="edit" data-i="${i}" title="Edit" aria-label="Edit this question">${icon('edit')}</button><button data-do="copy" data-i="${i}" title="Copy" aria-label="Copy">${icon('copy')}</button></div>
  </article>`);
  const node = el(`<article class="ai" data-i="${i}"><div class="body"></div></article>`);
  fill(node, m, i);
  return node;
}
function fill(node, m, i) {
  const live = run?.msg === m, body = $('.body', node);
  const wasOpen = $('details', body)?.open;
  body.innerHTML =
    (m.think?.trim() ? `<details class="thought"${wasOpen ? ' open' : ''}><summary>${live && !m.text ? 'Thinking it through' : 'How it thought about this'}</summary><div>${esc(m.think.trim())}</div></details>` : '') +
    (m.text ? `<div class="md">${Md.html(m.text)}</div>` : '') +
    (live && !m.text ? `<p class="wait"><span class="window small">${panes}</span><span>${esc(run.note || 'Thinking')}</span>${run.share !== undefined ? `<progress max="1" value="${run.share}"></progress>` : ''}</p>` : '') +
    (m.error ? `<p class="oops">${esc(m.error)}${m.key ? ' <button data-do="settings">Open Settings</button>' : ''}</p>` : '') +
    (m.stopped ? '<p class="note">You stopped this answer.</p>' : m.cut ? '<p class="note">The answer reached its length limit. Ask it to continue.</p>' : '');
  if (live) return;
  const q = chat.messages[i - 1] || {};
  if (m.text) body.append(el(`<div>${readLine(q, i)}</div>`));
  if (m.text && q.hits) body.append(hitList(q.hits, m.text));
  const stray = m.text && (q.hits || q.read?.length) ? strayNumbers(m.text, i) : [];
  if (stray.length) body.append(el(`<p class="note check">${stray.map(esc).join(' and ')} ${stray.length > 1 ? 'are' : 'is'} not written in the text that was found. Check ${stray.length > 1 ? 'them' : 'it'} before you use ${stray.length > 1 ? 'them' : 'it'}.</p>`));
  body.append(el(`<div class="acts">${m.text ? `<button data-do="copy" data-i="${i}" title="Copy" aria-label="Copy">${icon('copy')}</button><button data-do="say" data-i="${i}" title="Read aloud" aria-label="Read aloud">${icon('speak')}</button>` : ''}${i === chat.messages.length - 1 ? `<button data-do="again" data-i="${i}" title="Try again" aria-label="Try again">${icon('again')}</button>` : ''}</div>`));
}
// What was found in the folders: the file, the place and the words themselves, so the answer can be checked
const spots = (parts) => { const at = [...new Set(parts.map((p) => p.at).filter(Boolean))], kind = at[0]?.match(/^(page|slide) \d+$/)?.[1]; return kind && at.length > 1 ? `${kind}s ${at.map((a) => a.slice(kind.length + 1)).join(', ')}` : at.join('; '); };
function hitList(hits, answer) {
  const said = (f) => answer.toLowerCase().includes(f.name.toLowerCase()) || answer.toLowerCase().includes(f.name.toLowerCase().replace(/\.\w+$/, ''));
  const rows = [...hits.files].sort((a, b) => said(b) - said(a)), main = rows.filter(said).length || 3;
  const named = new Set(rows.map((f) => f.id)), others = hits.all.filter((f) => !named.has(f.id));
  const numbers = (answer.match(/[\p{L}\p{N}]+(?:[-./,:][\p{L}\p{N}]+)*/gu) || []).filter((w) => w.length > 1 && /\d/.test(w));
  const marks = [...new Set([...numbers, ...hits.words])].sort((a, b) => b.length - a.length).map((w) => esc(w).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  const mark = (t) => (marks.length ? esc(t).replace(new RegExp(`(?<![\\p{L}\\p{N}&#])(${marks.join('|')})`, 'giu'), '<mark>$1</mark>') : esc(t));
  const buttons = (f) => `<button data-do="open-file" data-id="${f.id}">Open</button>${Web ? '' : `<button data-do="reveal" data-id="${f.id}">Show in Finder</button>`}`;
  const place = (f) => [spots(f.parts || []), f.where && `in ${f.where}`].filter(Boolean).join(', ');
  const box = el(`<section class="found">
    <p>${hits.files.length ? `Searched ${hits.count.toLocaleString('en-US')} files and found:` : `Searched ${hits.count.toLocaleString('en-US')} files. Nothing new matched.`}${hits.waiting > 0 ? ` ${hits.waiting.toLocaleString('en-US')} more are still being read.` : ''}</p>
    ${rows.map((f, k) => `<details class="hit"${k >= main ? ' hidden' : ''}><summary>${icon('file')}<span><b>${esc(f.name)}</b> ${esc(place(f))}</span>${buttons(f)}</summary><div class="text">${f.parts.map((p) => `${p.at ? `<i>${esc(p.at)}</i>` : ''}<p>${mark(p.text)}</p>`).join('')}</div></details>`).join('')}
    ${others.length ? `<div class="others" hidden>${others.map((f) => `<div class="hit"><span class="plain">${icon('file')}<span><b>${esc(f.name)}</b> ${esc(place(f))}</span>${buttons(f)}</span></div>`).join('')}</div>` : ''}
    ${rows.length > main || others.length ? `<button class="more">Show ${rows.length - main + others.length} more ${rows.length - main + others.length === 1 ? 'file' : 'files'}</button>` : ''}
  </section>`);
  const more = $('.more', box);
  if (more) more.onclick = () => { box.querySelectorAll('[hidden]').forEach((n) => { n.hidden = false; }); more.remove(); if (QUICK) fit(); };
  box.querySelectorAll('details').forEach((d) => d.addEventListener('toggle', () => { const t = $('.text', d), first = $('mark', t); if (d.open && first) t.scrollTop = first.offsetTop - t.offsetTop - 40; if (QUICK) fit(); }));
  return box;
}
function paintLast() {
  const node = thread.lastElementChild, i = chat.messages.length - 1;
  if (!node?.classList.contains('ai')) return draw();
  const stick = nearEnd();
  fill(node, chat.messages[i], i);
  if (stick) toEnd();
  if (QUICK) fit();
}
function draw() {
  thread.replaceChildren(...chat.messages.map(bubble));
  const empty = !chat.messages.length;
  document.body.classList.toggle('empty', empty);
  if (QUICK) { scroller.hidden = empty; $('footer').hidden = empty || !!run; sync(); return; }
  $('header h1').textContent = chat.title;
  $('[data-do=export]').hidden = empty;
  $('.latest').hidden = true;
  drawList(); sync();
}
const nearEnd = () => scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < 90;
function toEnd(force) { if (force || nearEnd()) scroller.scrollTop = scroller.scrollHeight; }
scroller.addEventListener('scroll', () => { if (!QUICK) $('.latest').hidden = nearEnd(); }, { passive: true });

function when(at) {
  const day = (d) => new Date(d).setHours(0, 0, 0, 0), n = Math.round((day(Date.now()) - day(at)) / 86400000);
  return n <= 0 ? 'Today' : n === 1 ? 'Yesterday' : n < 7 ? 'This week' : n < 31 ? 'This month' : new Date(at).toLocaleDateString('en-GB', { month: 'long', year: 'numeric' });
}
let found = null;
function drawList() {
  const box = $('.chats'), rows = index.filter((c) => !found || found.has(c.id)).sort((a, b) => b.at - a.at);
  let last = '';
  box.replaceChildren(...rows.flatMap((c) => {
    const w = when(c.at), out = [];
    if (w !== last) out.push(el(`<h2>${last = w}</h2>`));
    out.push(el(`<div class="chat${c.id === chat.id ? ' on' : ''}"><button data-do="open" data-id="${c.id}"${c.id === chat.id ? ' aria-current="true"' : ''}>${c.online ? `<span class="net" title="Online chat">${icon('globe')}</span>` : ''}${esc(c.title || 'New chat')}</button><button class="bin" data-do="delete" data-id="${c.id}" title="Delete" aria-label="Delete ${esc(c.title)}">${icon('bin')}</button></div>`));
    return out;
  }));
  if (found && !rows.length) box.replaceChildren(el('<p class="none">No chat has those words.</p>'));
}

// ---------- saving ----------
async function save(c) {
  if (!c.messages.length) return;
  const row = { id: c.id, title: c.title, at: c.at, ...(c.online && { online: true }) };
  index = [row, ...index.filter((x) => x.id !== c.id)];
  try { await mac('save', { id: c.id, head: JSON.stringify(row), json: JSON.stringify(c) }); } catch (e) { toast(`This chat could not be saved. ${e.message || e}`); }
}
async function open(id) {
  if (id === chat.id) return;
  try { chat = run?.chat.id === id ? run.chat : JSON.parse(await mac('load', { id })); pending = []; input.value = ''; draw(); grow(); toEnd(true); input.focus(); turned(); }
  catch { toast('This chat could not be opened.'); }
}
function reset() { chat = fresh(); pending = []; input.value = ''; hush(); greet(); draw(); grow(); input.focus(); turned(); }
// The chat on screen may be online or on this device: show it, and start the AI on this device only when it is needed
function turned() { if (!Web) return; if (chat.online) greet(); Web.turn(!!chat.online); watch(); sync(); }
function setOnline(on) {
  settings.online = on; keep();
  if (on && chat.messages.length && !chat.online) { const text = input.value, files = pending; reset(); input.value = text; pending = files; grow(); toast('This is a new online chat. Nothing from your other chats is sent.'); return; }
  if (on) chat.online = true; else { delete chat.online; for (const m of chat.messages) delete m.tokens; for (const f of chat.files) delete f.tokens; }
  if (chat.messages.length) save(chat).then(drawList);
  turned();
}
async function remove(id) {
  const row = index.find((c) => c.id === id), json = await mac('load', { id }).catch(() => null);
  if (run?.chat.id === id) stop();
  await mac('delete', { id });
  index = index.filter((c) => c.id !== id);
  if (chat.id === id) reset(); else drawList();
  toast('Chat deleted.', json && ['Undo', async () => { await mac('save', { id, head: JSON.stringify(row), json }); index.push(row); drawList(); }]);
}

function toast(text, act) {
  if (QUICK) { $('textarea').placeholder = text; return; }
  const t = el(`<div class="toast"><span>${esc(text)}</span></div>`);
  if (act) { const b = el(`<button>${act[0]}</button>`); b.onclick = () => { t.remove(); act[1](); }; t.append(b); }
  $('.toasts').replaceChildren(t);
  setTimeout(() => t.remove(), act ? 8000 : 6000);
}

// ---------- voice ----------
async function listen() {
  if (hearing) return mac('listen-stop');
  if (run) return;
  hush();
  try { await mac('listen', { lang: settings.voice }); hearing = true; input.value = ''; input.placeholder = 'Listening. Pause when you finish.'; const s = $('.status'); if (s) s.textContent = `Your speech is turned into text on ${HERE}.`; sync(); }
  catch (e) { toast(e.message || String(e)); }
}
function endListening() { hearing = false; input.placeholder = QUICK ? 'Ask Homebody' : 'Ask, or drop a file here'; document.body.style.removeProperty('--level'); setLamp(lamp); sync(); }
// Speaks each sentence as soon as it is complete
function sayReady(text, from, end) {
  const rest = text.slice(from);
  if ((rest.match(/```/g) || []).length % 2) return from;
  const cut = end ? rest.length : Math.max(...[...rest.matchAll(/[.!?।](?=\s)|\n/g)].map((m) => m.index + 1), 0);
  const t = Md.plain(rest.slice(0, cut)).trim();
  if (t) { talking = true; mac('say', { text: t }); }
  return from + cut;
}
function hush() { if (talking) mac('hush'); talking = null; }

// ---------- settings ----------
async function getLibrary() { library = await mac('folders').catch(() => library); drawLibrary(); }
function drawLibrary() {
  sync();
  if (QUICK) return;
  const busy = library.of > library.done;
  $('.count').textContent = busy ? `${library.done.toLocaleString('en-US')} of ${library.of.toLocaleString('en-US')}` : library.read ? library.read.toLocaleString('en-US') : '';
  $('.count').title = busy ? 'Files read so far' : 'Files that can be searched';
  if ($('.folders').open) drawFolders();
}
function drawFolders() {
  const d = $('.folders'), n = (x) => x.toLocaleString('en-US'), busy = library.of > library.done;
  const skipped = library.list.reduce((a, f) => a + f.skipped, 0);
  const open = $('details', d)?.open;
  d.innerHTML = `<form method="dialog">
    <header><h2 tabindex="-1" autofocus>Folders</h2><button class="ghost" aria-label="Close">${icon('x')}</button></header>
    <p class="lead">Choose folders, and Homebody can find one fact among all the files in them.</p>
    ${library.list.map((f) => `<div class="folder">${icon('folder')}<span><b>${esc(f.name)}</b>${f.where ? ` in ${esc(f.where)}` : ''}<small>${f.ask ? `${n(f.read)} files read. To see new files, your browser needs your OK again.` : f.missing ? 'This folder is not here now. It may be on a disk that is not connected.' : f.waiting ? `${n(f.read)} files read, ${n(f.waiting)} to go` : `${n(f.read)} ${f.read === 1 ? 'file' : 'files'} read${f.fixed ? ` on ${esc(f.fixed)}. Add it again to take in changes.` : ''}`}</small></span>${f.ask ? `<button type="button" class="allow" data-do="folder-allow" data-id="${f.id}">Allow</button>` : ''}<button type="button" class="ghost" data-do="folder-remove" data-id="${f.id}" title="Stop searching this folder" aria-label="Stop searching ${esc(f.name)}">${icon('bin')}</button></div>`).join('')}
    ${busy ? `<p class="busy"><progress max="${library.of}" value="${library.done}"></progress><span>Reading ${n(library.done)} of ${n(library.of)}. You can use Homebody meanwhile.</span></p>` : ''}
    <button type="button" class="add" data-do="folder-add">${icon('plus')}Add a folder</button>
    ${Web ? '' : `<label><span>Read text in images too<small>For photos and scans saved as pictures. Slower the first time.</small></span><input type="checkbox" role="switch" name="images"${settings.images ? ' checked' : ''}></label>`}
    ${skipped ? `<details${open ? ' open' : ''}><summary>${n(skipped)} ${skipped === 1 ? 'file' : 'files'} could not be read</summary><ul></ul></details>` : ''}
    <div class="facts"><p>To search fast, Homebody keeps a copy of the text on ${HERE}. Removing a folder deletes that copy, not your files.${Web ? ' It reads PDF, Word, Excel, PowerPoint, CSV and text files.' : ' Files that are only in iCloud are left out until you download them.'}</p></div>
  </form>`;
  const more = $('details', d);
  const fill = async () => { if (more.open) $('ul', more).innerHTML = (await mac('skipped')).map((f) => `<li><b>${esc(f.name)}</b> ${esc(f.note)}</li>`).join(''); };
  if (more) { more.addEventListener('toggle', fill); fill(); }
}
async function openFolders() {
  const d = $('.folders');
  await getLibrary(); drawFolders();
  d.onchange = async (e) => { settings.images = e.target.checked; await keep(); mac('update-folders', { wait: 0 }); };
  d.onclick = (e) => { if (e.target === d) d.close(); };
  if (!d.open) d.showModal();
}
async function addFolder() {
  const first = !library.list.length;
  try { library = await mac('folder-add'); } catch (e) { toast(e.message || String(e)); return; }
  if (first && library.list.length) { settings.folders = true; keep(); }
  drawLibrary();
}

const SHORTCUTS = { 'alt+shift+space': '⌥⇧ Space', 'ctrl+alt+space': '⌃⌥ Space', 'cmd+shift+space': '⇧⌘ Space', none: 'No shortcut' };
async function openSettings() {
  if (Web) return openWebSettings();
  const d = $('.settings'), info = await mac('info');
  const options = (list, now) => list.map(([v, t]) => `<option value="${esc(v)}"${v === now ? ' selected' : ''}>${esc(t)}</option>`).join('');
  d.innerHTML = `<form method="dialog">
    <header><h2 tabindex="-1" autofocus>Settings</h2><button class="ghost" aria-label="Close">${icon('x')}</button></header>
    <label class="tall"><span>About you<small>Homebody keeps this in mind in every chat.</small></span><textarea name="about" rows="3" placeholder="My work, my languages, how I like answers">${esc(settings.about)}</textarea></label>
    <label><span>AI<small>${info.brains.length > 1 ? 'Careful knows more, but is much slower and needs more memory.' : `${esc(info.model)}, the only one on this Mac.`}</small></span><select name="brain"${info.brains.length > 1 ? '' : ' disabled'}>${options([['quick', 'Quick'], ['careful', 'Careful']].filter(([k]) => info.brains.includes(k)), info.brain)}</select></label>
    <label><span>Look</span><select name="look">${options([['night', 'Night'], ['day', 'Day'], ['auto', 'Same as the Mac']], settings.look)}</select></label>
    <label><span>Quick bar shortcut<small>Works in any app while Homebody is open.</small></span><select name="shortcut">${options(Object.entries(SHORTCUTS), settings.shortcut)}</select></label>
    <label><span>Voice language<small>${info.voices.length ? 'Languages your Mac can hear offline.' : 'Turn on Dictation in System Settings, Keyboard, to add a language.'}</small></span><select name="voice"${info.voices.length ? '' : ' disabled'}>${options([['', 'Same as the Mac'], ...info.voices.map((v) => [v.id, v.name])], settings.voice)}</select></label>
    <label><span>Read answers aloud when I talk</span><input type="checkbox" role="switch" name="aloud"${settings.aloud ? ' checked' : ''}></label>
    <label><span>Open when I log in</span><input type="checkbox" role="switch" name="login"${info.login ? ' checked' : ''}></label>
    <div class="facts"><p>Model: ${esc(info.model)}. Chats are saved on this Mac, in a folder only you can see.</p><button type="button" data-do="folder">Show the folder</button></div>
  </form>`;
  d.onchange = async (e) => {
    const { name, type, checked, value } = e.target, v = type === 'checkbox' ? checked : value;
    if (name === 'login') { try { await mac('login', { on: v }); } catch (x) { e.target.checked = !v; toast(x.message || String(x)); } return; }
    settings[name] = v;
    await keep();
    if (name === 'look') look();
    if (name === 'brain') { stop(); setLamp('waking'); await mac('brain', { id: v }); watch(); }
    if (name === 'shortcut' && !(await mac('shortcut', { keys: v }))) toast('Another app already uses this shortcut. Choose a different one.');
  };
  d.onclick = (e) => { if (e.target === d) d.close(); };
  d.showModal();
}
// In a browser there is no shortcut, login item or folder to show, but there are downloads to look after
async function openWebSettings() {
  const d = $('.settings'), info = await mac('info');
  d.innerHTML = `<form method="dialog">
    <header><h2 tabindex="-1" autofocus>Settings</h2><button class="ghost" aria-label="Close">${icon('x')}</button></header>
    <label class="tall"><span>About you<small>Homebody keeps this in mind in every chat.</small></span><textarea name="about" rows="3" placeholder="My work, my languages, how I like answers">${esc(settings.about)}</textarea></label>
    <label><span>Look</span><select name="look">${[['night', 'Night'], ['day', 'Day'], ['auto', 'Same as this device']].map(([v, t]) => `<option value="${v}"${v === settings.look ? ' selected' : ''}>${t}</option>`).join('')}</select></label>
    ${info.hears ? `<label><span>Read answers aloud when I talk</span><input type="checkbox" role="switch" name="aloud"${settings.aloud ? ' checked' : ''}></label>` : ''}
    <div class="brains online"><h3>Online AI<small>Stronger answers, free, with your own key. Only for chats where you switch Online on.</small></h3>
      <label><span>Service</span><select name="service">${info.services.map((s) => `<option value="${s.id}"${s.on ? ' selected' : ''}>${esc(s.label)}</option>`).join('')}</select></label>
      <p>${esc(info.service.note)}</p>
      ${info.service.ready ? '<div class="brain"><span>Your key works and is kept in this browser.</span><button type="button" data-do="key-forget">Remove key</button></div>' : `<ol><li><a href="${info.service.keys}" target="_blank" rel="noopener noreferrer">Get a free key from ${esc(info.service.maker)}</a>. Don’t add a payment method there, so it can never cost anything.</li><li>Paste it here:</li></ol><div class="key"><input name="key" type="password" autocomplete="off" spellcheck="false" aria-label="Your key" placeholder="Your key"><button type="button" data-do="key-use">Use it</button></div><p class="oops" role="alert" hidden></p>`}
      <p>Online chats never include your folders, your other chats or what you wrote in About you.</p></div>
    <div class="brains"><h3>AI on this device</h3>${info.brains.map((b) => `<div class="brain${b.on ? ' on' : ''}"><span><b>${b.label}</b><small>${esc(b.about)}</small></span>${b.on ? '<small>In use</small>' : `<button type="button" data-do="brain" data-id="${b.id}">${b.here ? 'Use' : `Get, ${b.size}`}</button>`}${b.here ? `<button type="button" class="ghost" data-do="brain-delete" data-id="${b.id}" title="Delete this download" aria-label="Delete the ${b.label} AI">${icon('bin')}</button>` : ''}</div>`).join('')}</div>
    <div class="facts"><p>Chats are saved in this browser, on this device only. Clearing the browser's data for this site deletes them, and the AI too.</p></div>
  </form>`;
  d.onchange = async (e) => {
    const { name, type, checked, value } = e.target;
    if (name === 'key') return;
    if (name === 'service') { await mac('service', { id: value }); openWebSettings(); turned(); return; }
    settings[name] = type === 'checkbox' ? checked : value;
    await keep();
    if (name === 'look') look();
  };
  d.onclick = (e) => { if (e.target === d) d.close(); };
  d.onkeydown = (e) => { if (e.key === 'Enter' && e.target.name === 'key') { e.preventDefault(); DO['key-use'](); } };
  if (!d.open) d.showModal();
}
let wantsOnline = false; // the person pressed Online before there was a key
async function askForKey() { wantsOnline = true; await openWebSettings(); const d = $('.settings'), k = $('.key input'); $('.online').scrollIntoView({ block: 'start' }); k?.focus(); d.addEventListener('close', () => { if (!$('.key input')?.value) wantsOnline = false; }, { once: true }); }
const keep = () => mac('settings', { json: JSON.stringify(settings) });
const dark = matchMedia('(prefers-color-scheme: dark)');
function look() { document.documentElement.dataset.look = settings.look === 'auto' ? (dark.matches ? 'night' : 'day') : settings.look; if (!QUICK) mac('look', { look: settings.look }); }
dark.addEventListener('change', look);

function greet() {
  if (QUICK) return;
  const h = new Date().getHours(), name = window.BOOT.name;
  $('.home h2').textContent = `${h < 5 ? 'Still up' : h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening'}${name ? `, ${name}` : ''}${h < 5 ? '?' : ''}`;
}

// ---------- actions ----------
const copied = (b) => { const old = b.innerHTML; b.innerHTML = b.dataset.do === 'copy-code' ? 'Copied' : icon('check'); setTimeout(() => { b.innerHTML = old; }, 1200); };
const DO = {
  new: reset, side: () => document.body.classList.toggle('side-open'), latest: () => toEnd(true), settings: openSettings, mic: listen,
  brain: async (b) => { settings.brain = b.dataset.id; await keep(); mac('brain', { id: b.dataset.id }); },
  'brain-delete': async (b) => { await mac('brain-delete', { id: b.dataset.id }); openWebSettings(); },
  'get-ai': () => { settings.online = false; keep(); reset(); },
  online: () => { if (run?.chat === chat) return; if (!chat.online && !Web.online().ready) return askForKey(); setOnline(!chat.online); },
  'key-use': async () => {
    const box = $('.key'), oops = $('.online .oops'), b = $('button', box);
    b.disabled = true; b.textContent = 'Checking'; oops.hidden = true;
    try { await mac('key-use', { key: $('input', box).value }); await openWebSettings(); if (wantsOnline) { wantsOnline = false; $('.settings').close(); setOnline(true); toast('Online is on. Your key works.'); } }
    catch (e) { oops.textContent = e.message; oops.hidden = false; b.disabled = false; b.textContent = 'Use it'; }
  },
  'key-forget': async () => { await mac('key-forget'); if (chat.online) setOnline(false); openWebSettings(); },
  'folder-allow': async (b) => { library = await mac('folder-allow', { id: +b.dataset.id }); drawLibrary(); },
  open: (b) => open(b.dataset.id), delete: (b) => remove(b.dataset.id),
  attach: () => { picker.accept = ''; picker.click(); },
  'start-file': () => { picker.accept = Web ? '.pdf,.docx,.xlsx,.csv,.pptx,.txt,.md' : '.pdf,.docx,.doc,.xlsx,.csv,.pptx,.txt,.md,.rtf'; picker.click(); },
  'start-image': () => { picker.accept = 'image/*'; picker.click(); },
  'start-write': () => { input.value = 'Write an email to '; grow(); input.focus(); input.setSelectionRange(input.value.length, input.value.length); },
  folders: openFolders, 'folder-add': addFolder,
  'folder-remove': async (b) => { library = await mac('folder-remove', { id: +b.dataset.id }); drawLibrary(); },
  'use-folders': () => { if (chat.online) return toast('Folder search works only on this device, so your files stay here. Turn Online off first.'); if (!library.list.length) return QUICK ? mac('open-folders') : openFolders(); settings.folders = !settings.folders; keep(); sync(); },
  'start-find': () => { if (chat.online) setOnline(false); if (!library.list.length) return openFolders(); settings.folders = true; keep(); input.placeholder = 'What should I find? For example: my car insurance policy number'; sync(); input.focus(); },
  'open-file': (b) => mac('open-file', { id: +b.dataset.id }).catch((e) => toast(e.message || String(e))), reveal: (b) => mac('reveal', { id: +b.dataset.id }).catch((e) => toast(e.message || String(e))),
  think: () => { settings.think = !settings.think; keep(); sync(); },
  copy: (b) => { mac('copy', { text: chat.messages[b.dataset.i].text }); copied(b); },
  'copy-code': (b) => { mac('copy', { text: $('code', b.closest('figure')).textContent }); copied(b); },
  'copy-last': (b) => { mac('copy', { text: chat.messages.findLast((m) => m.role === 'assistant')?.text || '' }); b.lastChild.textContent = 'Copied'; setTimeout(() => { b.lastChild.textContent = 'Copy'; }, 1200); },
  say: (b) => { if (talking) return hush(); talking = true; mac('say', { text: Md.plain(chat.messages[b.dataset.i].text) }); },
  again: (b) => askAgain(+b.dataset.i), whole: (b) => askAgain(+b.dataset.i, { wantAll: true }), edit: (b) => editQuestion(+b.dataset.i),
  export: () => mac('export', { name: `${(chat.title || 'Chat').replace(/[^\p{L}\p{M}\p{N} _-]/gu, '').trim().slice(0, 50) || 'Chat'}.md`, text: `# ${chat.title}\n\n${chat.messages.map((m) => `**${m.role === 'user' ? 'You' : 'Homebody'}:** ${m.files?.length ? `(${m.files.join(', ')}) ` : ''}${m.text}`).join('\n\n')}\n` }),
  restart: async () => { setLamp('waking'); await mac('restart'); }, folder: () => mac('folder'),
  'open-main': async () => { await save(chat); mac('open-main', { id: chat.id }); reset(); },
};
document.addEventListener('click', (e) => { const b = e.target.closest('[data-do]'); if (!b || b.disabled) return; if (b.closest('summary')) e.preventDefault(); if (b.closest('.side') && b.dataset.do !== 'delete') document.body.classList.remove('side-open'); DO[b.dataset.do]?.(b); });
form.addEventListener('submit', (e) => { e.preventDefault(); if (run) stop(); else send(); grow(); });
form.addEventListener('pointerdown', (e) => { if (!e.target.closest('button, textarea, .chip')) { e.preventDefault(); input.focus(); } });
input.addEventListener('input', grow);
input.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && e.keyCode !== 229) { e.preventDefault(); if (!run) { send(); grow(); } } });
picker.addEventListener('change', () => { add([...picker.files]); picker.value = ''; });
document.addEventListener('paste', (e) => { const f = [...e.clipboardData.files]; if (f.length && !e.clipboardData.getData('text/plain')) { e.preventDefault(); add(f); } });
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape' || $('dialog[open]')) return;
  if (hearing) mac('listen-stop', { cancel: true }); else if (run) stop(); else if (talking) hush(); else if (QUICK) mac('close-quick');
});
let over = 0;
document.addEventListener('dragenter', (e) => { if ([...e.dataTransfer.types].includes('Files')) { over++; if (!QUICK) $('.drop').hidden = false; } });
document.addEventListener('dragleave', () => { over = Math.max(0, over - 1); if (!over && !QUICK) $('.drop').hidden = true; });
document.addEventListener('dragover', (e) => e.preventDefault());
document.addEventListener('drop', (e) => { e.preventDefault(); over = 0; if (!QUICK) $('.drop').hidden = true; if ([...e.dataTransfer.items].some((i) => i.webkitGetAsEntry?.()?.isDirectory)) return toast('To search a whole folder, add it under Folders.', ['Open Folders', openFolders]); if (e.dataTransfer.files.length) add([...e.dataTransfer.files]); });
if (!QUICK) {
  let wait;
  $('.find input').addEventListener('input', (e) => { clearTimeout(wait); wait = setTimeout(async () => { const q = e.target.value.trim(); found = q ? new Set(await mac('search', { text: q })) : null; drawList(); }, 150); });
}
let tall = 0;
function fit() { requestAnimationFrame(() => { const h = Math.ceil($('#app').getBoundingClientRect().height); if (h !== tall) { tall = h; mac('fit', { height: h }); } }); }

// ---------- messages from the Mac app ----------
const HB = {
  heard({ text, done, error, level }) {
    if (level !== undefined) { document.body.style.setProperty('--level', level); return; }
    if (error) { endListening(); toast(error); return; }
    if (text !== undefined) { input.value = text; grow(); }
    if (done) { endListening(); if (text) send({ text, bySpeech: true }); }
  },
  job({ id, note }) { jobs.get(id)?.(note); },
  power({ low }) { lowPower = low; setLamp(lamp); },
  quiet() { talking = null; },
  async show({ id }) { index = JSON.parse(await mac('list')); await open(id); drawList(); },
  took({ json }) { settings = { ...settings, ...JSON.parse(json) }; look(); sync(); }, // changed in the other window
  async refresh() { index = JSON.parse(await mac('list')); drawList(); },
  ask({ text }) { reset(); input.value = `${text}\n\n`; grow(); input.focus(); input.setSelectionRange(input.value.length, input.value.length); },
  quickOpened() { if (!run && Date.now() - chat.at > 10 * 60000) reset(); input.focus(); fit(); },
  library({ done, of }) { library.done = done; library.of = of; if (done >= of) getLibrary(); else drawLibrary(); },
  folders: () => openFolders(),
  new: () => reset(), settings: () => openSettings(), mic: () => listen(), attach: () => DO.attach(),
  // Run by the installer: asks the real AI a few questions and reports what came back.
  async check() {
    const { model, lowPower: saving } = await mac('info'), out = { model, lowPowerMode: saving }, say = (messages, max = 60) => Ai.ask({ messages, max, extra: { temperature: 0 } });
    const c = Object.assign(document.createElement('canvas'), { width: 900, height: 420 }), g = c.getContext('2d');
    g.fillStyle = '#fff'; g.fillRect(0, 0, 900, 420); g.fillStyle = '#d0021b'; g.beginPath(); g.arc(200, 210, 120, 0, 7); g.fill(); g.fillStyle = '#000'; g.font = '600 64px sans-serif'; g.fillText('INVOICE 4821', 380, 230);
    const picture = c.toDataURL('image/jpeg', 0.9);
    const tests = {
      english: () => say([{ role: 'system', content: sys() }, { role: 'user', content: 'What is 17 + 25? Reply with the number only.' }]),
      gujarati: () => say([{ role: 'system', content: sys() }, { role: 'user', content: 'Kem cho? Mane ek line ma kaho ke tame shu kari shako cho.' }], 120),
      picture: () => say([{ role: 'user', content: [{ type: 'image_url', image_url: { url: picture } }, { type: 'text', text: 'What number is written here, and what colour is the circle? Answer in five words or fewer.' }] }]),
      thinking: () => Ai.ask({ think: true, max: 200, messages: [{ role: 'user', content: 'A shirt costs 800 after a 20% discount. What was the full price? Give the number only.' }] }),
      speed: () => say([{ role: 'user', content: 'Explain in about 120 words how a bill of lading works.' }], 220),
    };
    await awake();
    for (const [k, f] of Object.entries(tests)) { const t = performance.now(); try { const r = await f(); out[k] = { said: r.text.trim().slice(0, 400), seconds: +((performance.now() - t) / 1000).toFixed(1), perSecond: +(r.speed || 0).toFixed(1) }; } catch (e) { out[k] = { error: e.message }; } }
    // The installer puts a few sample papers in a test folder
    try {
      await mac('update-folders', { wait: 30 }); const t = performance.now(), question = 'What is my car insurance policy number?';
      const f = await Folders.find({ question, before: [{ role: 'system', content: sys() }], seen: new Set() });
      const r = await say([{ role: 'system', content: sys() }, { role: 'user', content: `${f.text}\n\n---\n\n${question}` }], 80);
      out.folders = { said: r.text.trim(), words: f.hits.words, files: f.hits.files.map((x) => x.name), searched: f.hits.count, seconds: +((performance.now() - t) / 1000).toFixed(1) };
    } catch (e) { out.folders = { error: e.message || String(e) }; }
    try { out.textReader = await mac('ocr', { data: picture.split(',')[1] }); } catch (e) { out.textReader = { error: e.message || String(e) }; }
    return JSON.stringify(out, null, 2);
  },
  async runCheck() { mac('checked', { json: await HB.check() }); },
  online: () => DO.online(),
  engine({ state, why }) { if (chat.online) return; setLamp(state); if (why) toast(why); if (state === 'waking') watch(); },
};
window.HB = HB;

(async () => {
  look(); greet(); draw(); setLamp('waking'); if (Web) { turned(); addEventListener('online', watch); addEventListener('offline', watch); } else watch();
  if (!QUICK) { index = JSON.parse(await mac('list')); drawList(); }
  await (firstLook = getLibrary());
  grow(); input.focus();
})();
})();

// Talks to the AI engine on this device, and decides what fits in its memory.
const Web = window.WEB || null; // set by site/site.js when Homebody runs in a web browser instead of the Mac app
const HERE = Web ? 'this device' : 'this Mac';
const Ai = (() => {
  const { port, key } = window.BOOT;
  const url = (path) => `http://127.0.0.1:${port}${path}`;
  const headers = { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` };
  const CONTEXT = window.BOOT.context || 16384;
  // online: only for chats that were started online, see site/online.js
  const limits = (online) => {
    const room = online ? Web.online().room : CONTEXT;
    return {
      history: Math.floor(room * 0.7), // tokens of chat sent with each question; the rest is room for the answer
      passages: Math.min(online ? 12000 : 3000, Math.floor(room * 0.4)), // passages picked from long files: enough to answer from, and still quick to read
      whole: Math.min(online ? 70000 : 20000, Math.floor(room * 0.6)), // a file up to this size can be read in one go
      part: Math.min(online ? 30000 : 6000, Math.floor(room * 0.4)), // bigger files are read in parts of this size
      image: window.BOOT.image || 1024,
    };
  };

  const post = (path, body, signal) => fetch(url(path), { method: 'POST', headers, body: JSON.stringify(body), signal });

  async function count(text, online) {
    if (Web) return Web.count(text, online);
    const r = await post('/tokenize', { content: text });
    if (!r.ok) throw new Error('The AI is not ready yet.');
    return (await r.json()).tokens.length;
  }

  const system = (about, online) => `You are Homebody, ${online ? 'a helpful assistant' : `a private assistant that runs entirely on this person's ${Web ? 'own device' : 'Mac'}, without the internet`}. Today is ${new Date().toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}.
- Reply in the language and script the person writes in. If they write Gujarati or Hindi in English letters, reply the same way.
- Start with the answer. Use short, plain sentences. Add detail only when it helps or is asked for.
- Use Markdown lists or tables only when they make the answer easier to read. Never use LaTeX.
- You cannot look anything up. If a fact may have changed, or you are not sure, say so. Never invent sources, figures or quotes.
- When text from files is given, answer from that text. Name the file, and the page, slide or rows. Copy names, numbers and dates exactly. If the answer is not in the text, say that you did not find it, and do not guess.
- For tables, use the totals already worked out by the app. Do not add up long lists of rows yourself; say when a figure has not been worked out.${about?.trim() && !online ? `\n\nAbout this person, in their own words:\n${about.trim()}` : ''}`;

  // Close to the values recommended for Qwen3.5. presence_penalty is a little lower in plain mode, so that answers do not drift into another language.
  const style = (think) => (think
    ? { temperature: 1, top_p: 0.95, top_k: 20, min_p: 0, presence_penalty: 1.5, reasoning_budget_tokens: 2000 }
    : { temperature: 0.7, top_p: 0.8, top_k: 20, min_p: 0, presence_penalty: 1.0 });

  // What the engine sends back, one piece at a time
  async function* pieces(body, signal, online) {
    if (Web) { yield* Web.chat(body, signal, online === true); return; }
    const r = await post('/v1/chat/completions', body, signal);
    if (!r.ok) {
      const e = await r.json().catch(() => null);
      throw Object.assign(new Error(e?.error?.message || `The AI engine answered with error ${r.status}.`), { kind: e?.error?.type });
    }
    const reader = r.body.getReader(), dec = new TextDecoder();
    let buf = '';
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return;
      buf += dec.decode(value, { stream: true });
      let nl;
      while ((nl = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, nl).trim(); buf = buf.slice(nl + 1);
        if (line.startsWith('error:')) throw new Error(JSON.parse(line.slice(6)).message || 'The AI engine stopped.');
        const data = line.startsWith('data:') ? line.slice(5).trim() : '';
        if (data && data !== '[DONE]') yield JSON.parse(data);
      }
    }
  }

  // Streams one answer. on({ reading }), on({ thinking }), on({ text })
  async function ask({ messages, think = false, max = 3000, signal, on = () => {}, extra = {}, online = false }) {
    let text = '', finish = null, speed = 0;
    try {
      for await (const j of pieces({
        messages, stream: true, return_progress: true, max_tokens: max + (think ? 2000 : 0),
        chat_template_kwargs: { enable_thinking: think }, ...style(think), ...extra,
      }, signal, online)) {
        if (j.error) throw new Error(j.error.message || 'The AI engine stopped.');
        const p = j.prompt_progress, c = j.choices?.[0];
        if (p) on({ reading: p.total > p.cache ? (p.processed - p.cache) / (p.total - p.cache) : 1 });
        if (c?.delta?.reasoning_content) on({ thinking: c.delta.reasoning_content });
        if (c?.delta?.content) { text += c.delta.content; on({ text: c.delta.content }); }
        if (c?.finish_reason) finish = c.finish_reason;
        if (j.timings) speed = j.timings.predicted_per_second;
      }
    } catch (e) {
      if (e.kind === 'exceed_context_size_error') e.message = 'This is too long for the AI to read at once. Start a new chat, or add a shorter file.';
      throw e;
    }
    if (!finish) throw new Error('The AI engine stopped in the middle of the answer.');
    return { text, finish, speed };
  }

  // 'waking' while the model loads, then 'awake' or 'asleep'. In a browser also 'none', before the AI is downloaded.
  async function state(online) {
    if (Web) return Web.state(online);
    try {
      const h = await fetch(url('/health'));
      if (!h.ok) return 'waking';
      const p = await fetch(url('/props'), { headers });
      return p.ok && (await p.json()).is_sleeping ? 'asleep' : 'awake';
    } catch { return 'off'; }
  }

  // ---------- files ----------
  const WHOLE = /\b(summar\w*|overview|whole|entire|key points|main points|tl;?dr|go through|read all|everything|proofread|translate|saransh|tunk ma|rewrite)\b|સારાંશ|सारांश|संक्षेप/i;
  const label = (p) => (p.at ? `[${p.at}]\n${p.text}` : p.text);
  const cost = (p) => (p.cost ??= Math.ceil(p.text.length / 2.6)); // until counted; errs on the high side
  async function measure(file, online) {
    if (file.tokens) return;
    file.tokens = await count(file.parts.map(label).join('\n\n'), online);
    const per = file.tokens / file.parts.reduce((n, p) => n + p.text.length + 12, 0);
    for (const p of file.parts) p.cost = Math.ceil((p.text.length + 12) * per * 1.1);
  }

  // Which parts of the file go with this question? Returns null when nothing new is needed.
  async function pick(file, question, seen, wantAll, online) {
    const LIMITS = limits(online);
    await measure(file, online);
    const all = file.parts.map((_, i) => i), fresh = all.filter((i) => !seen.has(i));
    if (!fresh.length) return null;
    if (file.tokens <= LIMITS.passages) return { use: fresh, whole: true };
    if (wantAll || WHOLE.test(question)) return file.tokens <= LIMITS.whole ? { use: fresh, whole: true } : { parts: true, whole: true };
    const ranked = Read.rank(file.parts, question), hits = ranked.filter((r) => r.score > 0 && r.score > ranked[0].score * 0.35);
    const use = new Set(seen.size ? [] : [0]);
    let left = LIMITS.passages - [...use].reduce((n, i) => n + cost(file.parts[i]), 0);
    for (const { i } of hits.length ? hits : seen.size ? [] : ranked) {
      if (seen.has(i) || use.has(i)) continue;
      if (cost(file.parts[i]) > left) break;
      use.add(i); left -= cost(file.parts[i]);
    }
    return use.size ? { use: [...use].sort((a, b) => a - b), whole: false } : null;
  }

  function groups(file, LIMITS) {
    const out = [[]];
    let size = 0;
    for (const p of file.parts) { if (size + cost(p) > LIMITS.part && out.at(-1).length) { out.push([]); size = 0; } out.at(-1).push(p); size += cost(p); }
    return out;
  }
  // Very long files: take notes part by part, then answer from the notes.
  async function notes(file, question, signal, step, online) {
    const LIMITS = limits(online), sets = groups(file, LIMITS), found = [];
    for (let i = 0; i < sets.length; i++) {
      step(i + 1, sets.length);
      const { text } = await ask({
        signal, online, max: Math.min(450, Math.floor(LIMITS.whole / sets.length)),
        on: ({ reading }) => reading != null && step(i + 1, sets.length, reading),
        messages: [{ role: 'user', content: `This is part ${i + 1} of ${sets.length} of the file "${file.name}".\n\n${sets[i].map(label).join('\n\n')}\n\n---\nThe person asked: ${question}\nWrite short notes of everything in this part that helps to answer. Keep names, dates, amounts and page, slide or row numbers exact. If nothing helps, write only: Nothing here.` }],
      });
      if (!/^nothing here/i.test(text.trim())) found.push(`Part ${i + 1}: ${text.trim()}`);
    }
    return found.join('\n\n') || 'Nothing in the file helps to answer this.';
  }

  const places = (file, use) => {
    const at = [...new Set(use.map((i) => file.parts[i].at))].filter(Boolean);
    const pages = at.map((a) => a.match(/^page (\d+)$/)?.[1]).filter(Boolean).map(Number);
    if (pages.length === at.length && pages.length) {
      const runs = [];
      for (const n of pages.sort((a, b) => a - b)) { const r = runs.at(-1); if (r && n === r[1] + 1) r[1] = n; else runs.push([n, n]); }
      return `${pages.length === 1 ? 'page' : 'pages'} ${runs.map(([a, b]) => (a === b ? a : b === a + 1 ? `${a}, ${b}` : `${a}–${b}`)).join(', ')}`;
    }
    return at.length && at.length <= 3 ? at.join('; ') : `${use.length} of ${file.parts.length} passages`;
  };

  // Builds the text sent to the AI for one question, and a record of what was read.
  async function compose({ question, files, seen, wantAll, signal, step, found, online = false }) {
    const blocks = [], read = [];
    for (const f of files) {
      const already = seen.get(f.name) || new Set();
      const got = await pick(f, question, already, wantAll, online);
      if (!got) continue;
      const intro = already.size ? '' : f.facts;
      if (got.parts) {
        blocks.push(`File "${f.name}". ${intro}\nNotes taken from the whole file:\n${await notes(f, question, signal, (n, of, share) => step(f.name, n, of, share), online)}`);
        read.push({ name: f.name, whole: true, use: [], places: 'the whole file, in parts' });
      } else {
        const partial = !got.whole ? `\nOnly the ${got.use.length} passages that best match the question are shown here, out of ${f.parts.length}.` : '';
        blocks.push(`File "${f.name}". ${intro}${partial}\n${got.use.map((i) => label(f.parts[i])).join('\n\n')}`);
        read.push({ name: f.name, whole: got.whole, use: got.use, places: got.whole ? 'the whole file' : places(f, got.use) });
      }
    }
    if (found) blocks.push(found);
    return { sent: blocks.length ? `${blocks.join('\n\n---\n\n')}\n\n---\n\n${question}` : question, read };
  }

  return { ask, state, count, compose, system, limits, headers, url };
})();

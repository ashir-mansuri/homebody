// The online mode: a stronger AI on a free plan, with the person's own key. It is off until they switch it on.
// Only messages of chats that were started online ever get here; web/app.js decides that for each chat.
export const SERVICES = {
  gemini: {
    label: 'Google Gemini', maker: 'Google', at: 'https://generativelanguage.googleapis.com/v1beta/openai', keys: 'https://aistudio.google.com/apikey',
    room: 120000, most: 8000, images: true,
    note: 'Good for most people. Knows many languages, and can look at images. On the free plan, Google may use what you send to improve its products, and people may read it.',
    // The newest plain Flash and Flash-Lite. Google retires models often, so the names are looked up and not fixed here.
    choose: (ids) => ({ deep: newest(ids, /^gemini-(\d+(?:\.\d+)?)-flash$/) || 'gemini-3.8-flash', quick: newest(ids, /^gemini-(\d+(?:\.\d+)?)-flash-lite$/) || 'gemini-3.5-flash-lite' }),
    effort: (think) => (think ? 'medium' : 'minimal'),
  },
  groq: {
    label: 'Groq', maker: 'Groq', at: 'https://api.groq.com/openai/v1', keys: 'https://console.groq.com/keys',
    room: 7000, most: 2000, images: false,
    note: 'Very fast, and it does not keep your messages by default. Only for short chats and small files. It can’t see images.',
    choose: (ids) => { const m = ['openai/gpt-oss-120b', 'openai/gpt-oss-20b'].find((x) => ids.includes(x)) || ids.find((x) => /gpt-oss|qwen/.test(x)) || 'openai/gpt-oss-120b'; return { deep: m, quick: m }; },
    effort: (think) => (think ? 'high' : 'low'),
  },
};
const newest = (ids, shape) => ids.map((id) => [id, shape.exec(id)?.[1]]).filter(([, v]) => v).sort((a, b) => b[1] - a[1])[0]?.[0];

const read = () => { try { return JSON.parse(localStorage.getItem('online')) || {}; } catch { return {}; } };
const write = (o) => localStorage.setItem('online', JSON.stringify(o));
const fail = (message, more) => Object.assign(new Error(message), more);

export const Online = {
  get id() { const s = read().service; return SERVICES[s] ? s : 'gemini'; },
  get service() { return SERVICES[Online.id]; },
  get key() { return read().keys?.[Online.id] || ''; },
  choose(id) { write({ ...read(), service: id }); },
  forget() { const o = read(); delete o.keys?.[Online.id]; delete o.models?.[Online.id]; write(o); },

  // Tries the key by asking which models it may use, and keeps it only if that works
  async use(key) {
    key = key.trim();
    if (!/^[\w.-]{20,300}$/.test(key)) throw fail('This does not look like a key. Copy the whole key and paste it here.');
    const r = await call('/models', key), ids = ((await r.json()).data || []).map((m) => m.id.replace(/^models\//, ''));
    const o = read();
    write({ ...o, service: Online.id, keys: { ...o.keys, [Online.id]: key }, models: { ...o.models, [Online.id]: { ...Online.service.choose(ids), on: today() } } });
  },
  async models() {
    const kept = read().models?.[Online.id];
    if (kept?.on === today()) return kept;
    try { await Online.use(Online.key); return read().models[Online.id]; } catch (e) { if (e.key) throw e; return kept || Online.service.choose([]); }
  },

  // The same pieces as the engine on this device sends
  async* chat(body, signal) {
    const s = Online.service, think = !!body.chat_template_kwargs?.enable_thinking, models = await Online.models();
    if (!s.images && body.messages.some((m) => Array.isArray(m.content))) throw fail(`${s.label} can’t look at images. Choose Google Gemini in Settings, or turn Online off.`);
    const ask = (model) => call('/chat/completions', Online.key, { model, messages: body.messages, stream: true, max_tokens: Math.min(s.most, think ? s.most : body.max_tokens), reasoning_effort: s.effort(think && model === models.deep) }, signal);
    let r;
    try { r = await ask(think ? models.deep : models.quick); }
    catch (e) { if (!e.limit || !think || models.deep === models.quick) throw e; r = await ask(models.quick); } // the stronger model has fewer free answers a day
    const reader = r.body.getReader(), dec = new TextDecoder();
    let buf = '';
    for (;;) {
      const { done, value } = await reader.read().catch((e) => { throw signal?.aborted ? e : fail('The connection was lost in the middle of the answer.'); });
      buf += done ? '\n' : dec.decode(value, { stream: true });
      let nl;
      while ((nl = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, nl).trim(); buf = buf.slice(nl + 1);
        const data = line.startsWith('data:') ? line.slice(5).trim() : '';
        if (!data || data === '[DONE]') continue;
        const j = JSON.parse(data), d = j.choices?.[0]?.delta;
        if (d?.reasoning) d.reasoning_content = d.reasoning;
        yield j;
      }
      if (done) return;
    }
  },

  // There is no counter for these models here. Bytes are a fair guess in every script, and err on the high side.
  count: (text) => Math.ceil(new TextEncoder().encode(text).length / 3.4),
};

const today = () => new Date().toDateString();
async function call(path, key, body, signal) {
  const s = Online.service;
  const r = await fetch(s.at + path, { method: body ? 'POST' : 'GET', headers: { Authorization: `Bearer ${key}`, ...(body && { 'Content-Type': 'application/json' }) }, body: body && JSON.stringify(body), signal, credentials: 'omit', referrerPolicy: 'no-referrer' })
    .catch((e) => { throw e.name === 'AbortError' ? e : fail(navigator.onLine ? `${s.maker} could not be reached. Check your internet, then try again.` : 'There is no internet. Turn Online off to use the AI on this device.'); });
  if (r.ok) return r;
  const said = await r.json().catch(() => null), why = [said].flat()[0]?.error?.message || '';
  if (r.status === 401 || r.status === 403 || /api.?key/i.test(why)) throw fail(`${s.maker} did not accept your key. Check it in Settings, or make a new one.`, { key: true });
  if (r.status === 413 || /too large|token count exceeds|context/i.test(why)) throw fail(why, { kind: 'exceed_context_size_error' });
  if (r.status === 429) throw fail(/minute|PerMinute/i.test(why) && !/PerDay|per day/i.test(why) ? 'That was too much in one minute for the free plan. Wait a minute, then try again.' : `Your free answers for now are used up.${s === SERVICES.gemini ? ` Google starts counting again at ${reset()}.` : ' Try again later.'} Until then, turn Online off to use the AI on this device.`, { limit: true });
  if (r.status >= 500) throw fail(`${s.maker} is too busy right now. Try again in a minute.`);
  throw fail(why || `${s.maker} answered with error ${r.status}.`);
}
// Google's free day starts at midnight in California. In the person's own time:
function reset() {
  const [h, m] = new Date().toLocaleTimeString('en-GB', { timeZone: 'America/Los_Angeles', hour: '2-digit', minute: '2-digit' }).split(':').map(Number);
  return new Date(Date.now() + ((24 - h) * 60 - m) * 60000).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
}

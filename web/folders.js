const mac = Web ? Web.mac : (op, args = {}) => window.webkit.messageHandlers.mac.postMessage({ op, ...args });

// Finds the right passages in the person's folders for one question.
const Folders = (() => {
  // Words that say "search for it" rather than what to search for
  const ASKING = new Set('find search look looking locate check give get need want see know folder folders finder file files document documents mention mentions mentioned contain contains containing say says said information info detail details much many exact exactly specific list'.split(' '));
  const own = (question) => {
    const out = [];
    for (const w of question.normalize('NFKC').match(/[\p{L}\p{M}\p{N}]+(?:[-./_'’,:][\p{L}\p{M}\p{N}]+)*/gu) || []) {
      const low = w.toLowerCase();
      if (Read.STOP.has(low) || ASKING.has(low) || /^\p{L}['’]/u.test(low) || (low.length < 2 && !/\d/.test(low))) continue;
      out.push(w);
      if (/^\d{1,3}(,\d{2,3})+$/.test(w)) out.push(w.replace(/,/g, ''));
    }
    return [...new Set(out)].slice(0, 16);
  };

  // Papers often use other words than the person does ("rent" and "monthly payment"), so the AI adds some.
  async function more(question, before, signal) {
    try {
      const { text } = await Ai.ask({
        signal, max: 70, extra: { temperature: 0, presence_penalty: 0 },
        messages: [...before, { role: 'user', content: `The person now asks: "${question.slice(0, 600)}"\n\nTheir files will be searched for exact words. Write up to 12 words that are likely to be in the right file: first the names, numbers and main nouns of the question, then other words for the same things. If the question is not in English, include the English words. Reply with only the words, separated by commas.` }],
      });
      return [...new Set(text.split(/[,;\n]/).map((w) => w.replace(/^[\s\d.)*"'“”-]*(?=\p{L}{2})|["'“”.\s]+$/gu, '').trim()).filter((w) => w.length > 1 && w.length < 40 && w.split(/\s+/).length <= 4 && !ASKING.has(w.toLowerCase()) && !Read.STOP.has(w.toLowerCase())))].slice(0, 14);
    } catch (e) { if (e.name === 'AbortError') throw e; return []; }
  }

  // One of the best passages has every word of the question, in some form
  const root = (w) => w.toLowerCase().replace(/(?<=\p{L}{4})(ies|ing|ed|es|s|y)$/u, '');
  const clear = (rows, words) => words.length > 1 && rows.slice(0, 5).some((r) => { const t = `${r.name} ${r.text}`.toLowerCase(); return words.every((w) => t.includes(root(w))); });

  // seen: passages this chat has already been given. before: the chat so far, so "and the second one?" makes sense.
  async function find({ question, before, seen, signal }) {
    const words = own(question);
    if (!words.length) return null;
    const state = await mac('update-folders', { wait: 2.5 }); // takes in files saved a moment ago
    const [a, all] = await Promise.all([mac('find', { words, limit: 40 }), mac('files-with-all', { words })]);
    // Asking the AI for other words takes a few seconds, so only do it when the person's own words did not find one clear passage
    const extra = clear(a, words) ? [] : await more(question, before, signal);
    const b = extra.length ? await mac('find', { words: extra, limit: 40 }) : [];

    // Join both lists: a passage high in either one is good, and high in both is best
    const score = new Map(), row = new Map();
    for (const [list, weight] of [[a, 1], [b, 0.8]]) list.forEach((r, i) => { row.set(r.row, r); score.set(r.row, (score.get(r.row) || 0) + weight / (10 + i)); });
    const files = new Map();
    let left = Ai.limits().passages;
    for (const [k] of [...score].sort((x, y) => y[1] - x[1])) {
      const r = row.get(k), cost = Math.ceil(r.text.length / 2.8) + 20, file = files.get(r.id);
      if (seen.has(k) || !r.text.trim() || file?.parts.length >= 4 || (!file && files.size >= 8)) continue;
      if (cost > left) { if (files.size) break; r.text = r.text.slice(0, left * 2); }
      left -= cost;
      if (file) file.parts.push({ row: k, at: r.at, text: r.text }); else files.set(r.id, { id: r.id, name: r.name, where: r.where, parts: [{ row: k, at: r.at, text: r.text }] });
    }
    const hits = [...files.values()];
    for (const f of hits) f.parts.sort((x, y) => x.row - y.row);
    const count = state.read.toLocaleString('en-US');
    const listed = all.length ? `\n\nFiles that contain every one of these words (${words.join(', ')}): ${all.length}. ${all.slice(0, 25).map((f) => `"${f.name}"${f.where ? ` in ${f.where}` : ''}`).join('; ')}${all.length > 25 ? '; and more' : ''}.` : '';
    const text = hits.length
      ? `The person's folders were searched (${count} files). These passages match best, but not all of them may be useful.\n\n${hits.map((f) => `File "${f.name}"${f.where ? ` in ${f.where}` : ''}:\n${f.parts.map((p) => (p.at ? `[${p.at}]\n${p.text}` : p.text)).join('\n\n')}`).join('\n\n---\n\n')}${listed}`
      : `The person's folders were searched (${count} files) and nothing new was found for these words: ${[...words, ...extra].join(', ')}.${listed}`;
    return { text, hits: { count: state.read, waiting: state.of - state.done, words: [...words, ...extra], files: hits, all: all.length > hits.length ? all.slice(0, 100).map(({ id, name, where }) => ({ id, name, where })) : [] } };
  }
  return { find, own };
})();

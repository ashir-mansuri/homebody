// Markdown to safe HTML. Everything is escaped first, so nothing the AI writes can run as code.
const Md = (() => {
  const esc = (s) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  function inline(src) {
    const keep = [];
    const hold = (html) => `\u0001${keep.push(html) - 1}\u0002`;
    let s = src.replace(/[\u0001\u0002]/g, '')
      .replace(/(`+)([\s\S]*?[^`])\1(?!`)/g, (_, t, code) => hold(`<code>${esc(code.trim())}</code>`));
    s = esc(s)
      .replace(/!?\[([^\]]+)\]\((https?:\/\/(?:[^\s()]|\([^\s()]*\))+)(?:\s+&quot;.*?&quot;)?\)/g, (_, t, url) => hold(`<a href="${url}">`) + t + hold('</a>'))
      .replace(/(^|[\s(])(https?:\/\/[^\s<]*[^\s<.,;:!?)\]])/g, (_, a, url) => a + hold(`<a href="${url}">${url}</a>`))
      .replace(/\*\*(?=\S)([\s\S]*?\S)\*\*/g, '<strong>$1</strong>')
      .replace(/(^|[^\w*])\*(?=[^\s*])([^*\n]*?[^\s*])\*(?!\w)/g, '$1<em>$2</em>')
      .replace(/(^|[^\w])_(?=\S)([^_\n]*?\S)_(?!\w)/g, '$1<em>$2</em>')
      .replace(/~~(?=\S)([\s\S]*?\S)~~/g, '<del>$1</del>')
      .replace(/\\([\\`*_{}\[\]()#+\-.!|~])/g, '$1');
    return s.replace(/\u0001(\d+)\u0002/g, (_, i) => keep[i]);
  }

  const cells = (l) => l.trim().replace(/^\||\|$/g, '').split(/(?<!\\)\|/).map((c) => c.replace(/\\\|/g, '|').trim());
  const RULE = /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/;
  const ITEM = /^(\s*)([-*+•]|\d{1,3}[.)])\s+(.*)$/;

  function list(lines) {
    // Nested by indentation
    const indent = lines[0].match(ITEM)[1].length, ordered = /\d/.test(lines[0].match(ITEM)[2]);
    const start = ordered ? parseInt(lines[0].match(ITEM)[2], 10) : 1;
    let html = '';
    for (let i = 0; i < lines.length;) {
      const text = [lines[i].match(ITEM)[3]], sub = [];
      i++;
      while (i < lines.length) {
        const m = lines[i].match(ITEM);
        if (m && m[1].length <= indent + 1) break;
        if (m || sub.length) sub.push(lines[i]); else text.push(lines[i].trim());
        i++;
      }
      const t = text.join('\n'), task = t.match(/^\[([ xX])\]\s+/);
      html += `<li${task ? ' class="task"' : ''}>${task ? `<i class="box${task[1] === ' ' ? '' : ' on'}"></i>` : ''}${inline(task ? t.slice(task[0].length) : t).replace(/\n/g, '<br>')}${sub.length ? blocks(sub.map((l) => l.slice(Math.min(l.search(/\S|$/), sub[0].search(/\S|$/))))) : ''}</li>`;
    }
    return ordered ? `<ol${start > 1 ? ` start="${start}"` : ''}>${html}</ol>` : `<ul>${html}</ul>`;
  }

  function blocks(lines) {
    let html = '';
    for (let i = 0; i < lines.length;) {
      const l = lines[i];
      const fence = l.match(/^\s*(```+|~~~+)\s*([\w+#.-]*)/);
      if (fence) {
        const code = [], pad = l.search(/\S/);
        for (i++; i < lines.length && !lines[i].trim().startsWith(fence[1]); i++) code.push(lines[i].slice(Math.min(pad, Math.max(lines[i].search(/\S|$/), 0))));
        i++;
        html += `<figure class="code"><figcaption><span>${esc(fence[2])}</span><button type="button" data-do="copy-code">Copy</button></figcaption><pre><code>${esc(code.join('\n'))}</code></pre></figure>`;
      } else if (!l.trim()) i++;
      else if (/^\s*#{1,6}\s+/.test(l)) {
        const m = l.match(/^\s*(#{1,6})\s+(.*?)\s*#*$/);
        html += `<h${Math.min(m[1].length + 2, 6)}>${inline(m[2])}</h${Math.min(m[1].length + 2, 6)}>`; i++;
      } else if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(l)) { html += '<hr>'; i++; }
      else if (l.includes('|') && RULE.test(lines[i + 1] || '') && (lines[i + 1].includes('|') || cells(l).length === 1)) {
        const head = cells(l), align = cells(lines[i + 1]).map((c) => (/^:-+:$/.test(c) ? 'center' : /-:$/.test(c) ? 'right' : ''));
        const td = (tag, c, k) => `<${tag}${align[k] ? ` class="${align[k]}"` : ''}>${inline(c || '').replace(/&lt;br\s*\/?&gt;/g, '<br>')}</${tag}>`;
        let body = '';
        for (i += 2; i < lines.length && lines[i].includes('|') && lines[i].trim(); i++) { const c = cells(lines[i]); body += `<tr>${head.map((_, k) => td('td', c[k], k)).join('')}</tr>`; }
        html += `<div class="table"><table><thead><tr>${head.map((c, k) => td('th', c, k)).join('')}</tr></thead><tbody>${body}</tbody></table></div>`;
      } else if (/^\s*>/.test(l)) {
        const q = [];
        for (; i < lines.length && /^\s*>/.test(lines[i]); i++) q.push(lines[i].replace(/^\s*>\s?/, ''));
        html += `<blockquote>${blocks(q)}</blockquote>`;
      } else if (ITEM.test(l)) {
        const items = [], base = l.match(ITEM)[1].length, kind = /\d/.test(l.match(ITEM)[2]);
        for (; i < lines.length; i++) {
          const m = lines[i].match(ITEM);
          if (m && m[1].length <= base + 1 && /\d/.test(m[2]) !== kind) break;
          if (!m && !lines[i].trim()) { const next = lines.slice(i + 1).find((x) => x.trim()); if (!next || !(ITEM.test(next) || /^\s{2,}/.test(next))) break; continue; }
          if (!m && !/^\s{2,}/.test(lines[i]) && !lines[i - 1].trim()) break;
          if (!m && /^\s*(#{1,6}\s|```|>)/.test(lines[i]) && lines[i].search(/\S/) <= base) break;
          items.push(lines[i]);
        }
        html += list(items);
      } else {
        const p = [];
        for (; i < lines.length && lines[i].trim() && !(p.length && (/^\s*(#{1,6}\s|```|~~~|>)/.test(lines[i]) || ITEM.test(lines[i]) || (lines[i].includes('|') && RULE.test(lines[i + 1] || '')))); i++) p.push(lines[i].trim());
        html += `<p>${inline(p.join('\n')).replace(/\n/g, '<br>')}</p>`;
      }
    }
    return html;
  }

  // For reading aloud
  const plain = (s) => s.replace(/```[\s\S]*?(```|$)/g, ' ').replace(/^\s*\|?[\s:|-]+\|?\s*$/gm, '').replace(/!?\[([^\]]+)\]\([^)]*\)/g, '$1').replace(/https?:\/\/\S+/g, 'a link')
    .replace(/^\s*#+\s*/gm, '').replace(/^\s*[-*+•]\s+/gm, '').replace(/^\s*>\s?/gm, '').replace(/[*_`~]+/g, '').replace(/\s*\|\s*/g, ', ').replace(/^, |, $/gm, '');
  return { html: (s) => blocks(s.replace(/\r/g, '').replace(/\t/g, '    ').split('\n')), plain, esc };
})();
if (typeof module !== 'undefined') module.exports = Md;

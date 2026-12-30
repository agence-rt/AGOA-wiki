'use strict';
/* Convertit un fichier Markdown simple en page : titres, listes, cases à cocher, tableaux,
   citations, code, gras, italique et liens. [texte](page:Titre) devient un lien vers la page importée. */

const LINK_OK = /^(https?:|mailto:)/i;

function inline(src, resolvePage) {
  const out = [];
  const push = (text, marks) => {
    if (!text) return;
    out.push(marks.length ? { type: 'text', text, marks } : { type: 'text', text });
  };
  const walk = (s, marks) => {
    const re = /\\([\\`*_[\]()|#-])|`([^`]+)`|\*\*(.+?)\*\*|\*([^*\s][^*]*)\*|\[([^\]]+)\]\(([^)]+)\)/g;
    let last = 0;
    let m;
    while ((m = re.exec(s))) {
      push(s.slice(last, m.index), marks);
      last = re.lastIndex;
      if (m[1]) push(m[1], marks);
      else if (m[2]) push(m[2], marks.concat({ type: 'code' }));
      else if (m[3]) walk(m[3], marks.concat({ type: 'bold' }));
      else if (m[4]) walk(m[4], marks.concat({ type: 'italic' }));
      else {
        let href = m[6].trim();
        if (/^page:/i.test(href)) {
          const id = resolvePage && resolvePage(href.slice(5).trim());
          href = id ? 'agoa-wiki:' + id : '';
        } else if (!LINK_OK.test(href)) href = '';
        walk(m[5], href ? marks.concat({ type: 'link', attrs: { href } }) : marks);
      }
    }
    push(s.slice(last), marks);
  };
  walk(src, []);
  return out;
}

const cells = (line) =>
  line.trim().replace(/^\|/, '').replace(/\|$/, '').split(/(?<!\\)\|/).map((c) => c.trim());

function toDoc(md, resolvePage) {
  const lines = String(md || '').replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').split('\n');
  let title = '';
  let i = 0;
  while (i < lines.length && !lines[i].trim()) i++;
  const first = /^#\s+(.+)$/.exec(lines[i] || '');
  if (first) {
    title = first[1].trim();
    i++;
  }
  const para = (s) => {
    const content = inline(s, resolvePage);
    return content.length ? { type: 'paragraph', content } : { type: 'paragraph' };
  };
  const out = [];
  const LIST = [
    ['taskList', /^\s*[-*]\s+\[( |x|X)\]\s+(.*)$/, (m) => ({ type: 'taskItem', attrs: { checked: m[1] !== ' ' }, content: [para(m[2])] })],
    ['bulletList', /^\s*[-*]\s+(?!\[[ xX]\]\s)(.*)$/, (m) => ({ type: 'listItem', content: [para(m[1])] })],
    ['orderedList', /^\s*\d+[.)]\s+(.*)$/, (m) => ({ type: 'listItem', content: [para(m[1])] })],
  ];
  while (i < lines.length) {
    const line = lines[i];
    let m;
    if (!line.trim()) {
      i++;
    } else if (/^```/.test(line)) {
      const code = [];
      i++;
      while (i < lines.length && !/^```/.test(lines[i])) code.push(lines[i++]);
      i++;
      const text = code.join('\n');
      out.push(text ? { type: 'codeBlock', content: [{ type: 'text', text }] } : { type: 'codeBlock' });
    } else if ((m = /^(#{1,6})\s+(.+)$/.exec(line))) {
      out.push({ type: 'heading', attrs: { level: Math.min(3, m[1].length) }, content: inline(m[2].trim(), resolvePage) });
      i++;
    } else if (/^\s*(---+|\*\*\*+)\s*$/.test(line)) {
      out.push({ type: 'horizontalRule' });
      i++;
    } else if (/^\s*\|/.test(line) && /^\s*\|?[\s:|-]+\|?\s*$/.test(lines[i + 1] || '') && /-/.test(lines[i + 1] || '')) {
      const head = cells(line);
      const row = (vals, type) => ({ type: 'tableRow', content: head.map((_, k) => ({ type, content: [para(vals[k] || '')] })) });
      const rows = [row(head, 'tableHeader')];
      i += 2;
      while (i < lines.length && /^\s*\|/.test(lines[i])) rows.push(row(cells(lines[i++]), 'tableCell'));
      out.push({ type: 'table', content: rows });
    } else if (/^>\s?/.test(line)) {
      const content = [];
      while (i < lines.length && /^>\s?/.test(lines[i])) content.push(para(lines[i++].replace(/^>\s?/, '')));
      out.push({ type: 'callout', content });
    } else {
      const kind = LIST.find(([, re]) => re.test(line));
      if (kind) {
        const items = [];
        while (i < lines.length && (m = kind[1].exec(lines[i]))) {
          items.push(kind[2](m));
          i++;
        }
        out.push({ type: kind[0], content: items });
      } else {
        out.push(para(line.trim()));
        i++;
      }
    }
  }
  return { title, doc: { type: 'doc', content: out.length ? out : [{ type: 'paragraph' }] } };
}

module.exports = { toDoc };

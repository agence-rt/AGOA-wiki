'use strict';
/* Importe des fichiers Markdown : un fichier = une page, dans l'ordre des noms de fichiers.
   Les fichiers sont tous lus avant de créer la première page. */
const fs = require('fs');
const path = require('path');
const store = require('./store');
const { toDoc } = require('./markdown');

/* « # 🏠 Accueil » : l'emoji placé avant le titre devient l'icône de la page. */
function splitIcon(title) {
  const m = /^(\p{Extended_Pictographic}[\u{1F3FB}-\u{1F3FF}\uFE0F]*(?:\u200D\p{Extended_Pictographic}\uFE0F?)*)\s*(\S.*)$/u.exec(title);
  return m ? { icon: m[1], title: m[2] } : { icon: '', title };
}

const key = (s) => String(s).normalize('NFC').trim().toLowerCase();

function importFiles(dir, files, who) {
  const sources = files
    .slice()
    .sort((a, b) => path.basename(a).localeCompare(path.basename(b), 'fr', { numeric: true }))
    .map((f) => {
      const md = fs.readFileSync(f, 'utf8');
      return { md, ...splitIcon(toDoc(md).title || path.basename(f).replace(/\.(md|markdown|txt)$/i, '')) };
    });
  const pages = sources.map((s) => ({ s, page: store.create(dir, { title: s.title, icon: s.icon }, who) }));
  const ids = new Map(pages.map(({ s, page }) => [key(s.title), page.id]));
  for (const { s, page } of pages) {
    const { doc } = toDoc(s.md, (t) => ids.get(key(t)));
    store.saveContent(dir, page.id, { title: s.title, doc }, page.rev, who);
  }
  return pages.map(({ page }) => page.id);
}

module.exports = { importFiles };

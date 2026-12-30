'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { toDoc } = require('../lib/markdown');
const { importFiles } = require('../lib/importer');
const store = require('../lib/store');

test('structure de la page', () => {
  const { title, doc } = toDoc('# Titre\n\nUn **mot** ici.\n\n## Partie\n- a\n- b\n\n1. un\n2. deux\n\n- [ ] à faire\n- [x] fait\n\n---\n> note');
  assert.equal(title, 'Titre');
  assert.deepEqual(doc.content.map((n) => n.type), ['paragraph', 'heading', 'bulletList', 'orderedList', 'taskList', 'horizontalRule', 'callout']);
  assert.deepEqual(doc.content[0].content[1], { type: 'text', text: 'mot', marks: [{ type: 'bold' }] });
  assert.deepEqual(doc.content[4].content.map((x) => x.attrs.checked), [false, true]);
});

test('tableau : lignes incomplètes complétées', () => {
  const t = toDoc('| A | B |\n| --- | --- |\n| 1 | 2 |\n| 3 |').doc.content[0];
  assert.equal(t.type, 'table');
  assert.equal(t.content.length, 3);
  assert.equal(t.content[0].content[0].type, 'tableHeader');
  assert.ok(t.content.every((r) => r.content.length === 2));
});

test('liens : pages, web, et adresses dangereuses neutralisées', () => {
  const s = JSON.stringify(toDoc('[a](page:Accueil) [b](https://x.fr) [c](javascript:alert(1)) [d](file:///c:/x)', (t) => (t === 'Accueil' ? 'abcdefgh' : null)).doc);
  assert.match(s, /agoa-wiki:abcdefgh/);
  assert.match(s, /https:\/\/x\.fr/);
  assert.doesNotMatch(s, /javascript:|file:/);
});

test('fichier vide', () => {
  assert.deepEqual(toDoc('').doc, { type: 'doc', content: [{ type: 'paragraph' }] });
});

test('import : ordre, titres et liens croisés', (t) => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'agoa-wiki-'));
  t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  fs.writeFileSync(path.join(d, '10.md'), '# Dernière\nfin');
  fs.writeFileSync(path.join(d, '2.md'), '# 🏗️ Première\n[suite](page:Dernière)');
  importFiles(d, [path.join(d, '10.md'), path.join(d, '2.md')], 'M');
  const pages = store.loadAll(d).pages.sort((a, b) => a.order - b.order);
  assert.deepEqual(pages.map((p) => p.title), ['Première', 'Dernière']);
  assert.deepEqual(pages.map((p) => p.icon), ['🏗️', '']);
  assert.ok(JSON.stringify(pages[0].doc).includes('agoa-wiki:' + pages[1].id));
});

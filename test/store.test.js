'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const store = require('../lib/store');

const tmp = (t) => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'agoa-wiki-'));
  t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  return d;
};
const doc = (text) => ({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] });
const body = (p) => JSON.stringify(p.doc);
const pageFile = (d, id) => path.join(d, 'pages', id + '.json');

test('créer puis relire une page', (t) => {
  const d = tmp(t);
  const p = store.create(d, { title: 'Accueil', doc: doc('bonjour') }, 'Marie');
  const { pages, errors } = store.loadAll(d);
  assert.equal(errors.length, 0);
  assert.equal(pages.length, 1);
  assert.equal(pages[0].id, p.id);
  assert.equal(pages[0].title, 'Accueil');
  assert.equal(pages[0].updatedBy, 'Marie');
});

test('deux personnes enregistrent la même page : les deux textes subsistent', (t) => {
  const d = tmp(t);
  const p = store.create(d, { title: 'Outils', doc: doc('départ') }, 'Marie');
  const a = store.saveContent(d, p.id, { title: 'Outils', doc: doc('texte de Marie') }, p.rev, 'Marie');
  assert.equal(a.conflict, false);
  const b = store.saveContent(d, p.id, { title: 'Outils', doc: doc('texte de JB') }, p.rev, 'JB');
  assert.equal(b.conflict, true);
  assert.match(b.copy.title, /version de JB/);
  const all = store.loadAll(d).pages;
  assert.equal(all.length, 2);
  assert.match(body(all.find((x) => x.id === p.id)), /texte de Marie/);
  assert.match(body(all.find((x) => x.id === b.copy.id)), /texte de JB/);
});

test('même contenu enregistré deux fois : pas de faux conflit', (t) => {
  const d = tmp(t);
  const p = store.create(d, { title: 'A', doc: doc('x') }, 'Marie');
  store.saveContent(d, p.id, { title: 'A', doc: doc('y') }, p.rev, 'Marie');
  const r = store.saveContent(d, p.id, { title: 'A', doc: doc('y') }, p.rev, 'JB');
  assert.equal(r.conflict, false);
  assert.equal(store.loadAll(d).pages.length, 1);
});

test('déplacer une page pendant qu’un collègue la modifie ne crée pas de conflit', (t) => {
  const d = tmp(t);
  const a = store.create(d, { title: 'A' }, 'M');
  const b = store.create(d, { title: 'B' }, 'M');
  store.move(d, b.id, a.id, 0);
  const r = store.saveContent(d, b.id, { title: 'B', doc: doc('z') }, b.rev, 'JB');
  assert.equal(r.conflict, false);
  assert.equal(r.page.parent, a.id);
});

test('copie en conflit de Dropbox : devient une page, une seule fois', (t) => {
  const d = tmp(t);
  const p = store.create(d, { title: 'Accueil', doc: doc('un') }, 'M');
  const other = Object.assign(JSON.parse(fs.readFileSync(pageFile(d, p.id), 'utf8')), { doc: doc('deux'), rev: 'autre' });
  const name = p.id + ' (Copie en conflit de PC-JB 2026-12-30).json';
  fs.writeFileSync(path.join(d, 'pages', name), JSON.stringify(other));
  let pages = store.loadAll(d).pages;
  assert.equal(pages.length, 2);
  assert.ok(pages.some((x) => /version en conflit/.test(x.title) && /deux/.test(body(x))));
  assert.ok(fs.existsSync(path.join(d, 'pages', name + '.fusionne')));
  pages = store.loadAll(d).pages;
  assert.equal(pages.length, 2);
});

test('fichier illisible : les autres pages s’ouvrent et il reste intact', (t) => {
  const d = tmp(t);
  store.create(d, { title: 'Bonne' }, 'M');
  const bad = pageFile(d, 'abcdefgh');
  fs.writeFileSync(bad, '{ cassé');
  const { pages, errors } = store.loadAll(d);
  assert.equal(pages.length, 1);
  assert.equal(errors.length, 1);
  assert.equal(fs.readFileSync(bad, 'utf8'), '{ cassé');
  assert.throws(() => store.saveContent(d, 'abcdefgh', { title: 'x', doc: doc('x') }, 'r', 'M'));
  assert.equal(fs.readFileSync(bad, 'utf8'), '{ cassé');
});

test('une page ne peut pas aller dans sa propre sous-page', (t) => {
  const d = tmp(t);
  const a = store.create(d, { title: 'A' }, 'M');
  const b = store.create(d, { title: 'B', parent: a.id }, 'M');
  assert.throws(() => store.move(d, a.id, b.id, 0), /sous-page/);
  assert.throws(() => store.move(d, a.id, a.id, 0), /sous-page/);
});

test('ordre après déplacement', (t) => {
  const d = tmp(t);
  const ids = ['A', 'B', 'C'].map((x) => store.create(d, { title: x }, 'M').id);
  store.move(d, ids[2], null, 0);
  const order = () => store.loadAll(d).pages.sort((x, y) => x.order - y.order).map((x) => x.title).join('');
  assert.equal(order(), 'CAB');
  store.move(d, ids[2], null, 2);
  assert.equal(order(), 'ABC');
});

test('historique : on retrouve et restaure une version', (t) => {
  const d = tmp(t);
  const p = store.create(d, { title: 'A', doc: doc('première') }, 'M');
  store.saveContent(d, p.id, { title: 'A', doc: doc('seconde') }, p.rev, 'JB');
  const h = store.history(d, p.id);
  assert.equal(h.length, 1);
  assert.match(JSON.stringify(store.readVersion(d, p.id, h[0].version).doc), /première/);
  const r = store.restore(d, p.id, h[0].version, 'M');
  assert.match(body(r), /première/);
  assert.ok(store.history(d, p.id).some((v) => /seconde/.test(JSON.stringify(store.readVersion(d, p.id, v.version).doc))));
});

test('corbeille : rien n’est effacé, et les sous-pages suivent', (t) => {
  const d = tmp(t);
  const a = store.create(d, { title: 'A' }, 'M');
  const b = store.create(d, { title: 'B', parent: a.id }, 'M');
  store.setTrashed(d, a.id, true);
  let pages = store.loadAll(d).pages;
  assert.equal(pages.length, 2);
  assert.ok(pages.find((x) => x.id === a.id).trashed);
  store.setTrashed(d, a.id, false);
  pages = store.loadAll(d).pages;
  assert.ok(!pages.find((x) => x.id === a.id).trashed);
  assert.equal(pages.find((x) => x.id === b.id).parent, a.id);
});

test('identifiants et images dangereux refusés', (t) => {
  const d = tmp(t);
  assert.throws(() => store.saveContent(d, '../x', { title: '', doc: doc('') }, '', 'M'));
  assert.throws(() => store.readVersion(d, 'abcdefgh', '../../secret'));
  assert.throws(() => store.addImage(d, Buffer.from('<svg/>'), 'svg'));
  assert.throws(() => store.addImage(d, Buffer.from('pas une image'), 'png'));
  const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10]), Buffer.from('x')]);
  const n = store.addImage(d, png, 'png');
  assert.equal(n, store.addImage(d, png, 'png'));
  assert.ok(fs.existsSync(store.imagePath(d, n)));
  assert.equal(store.imagePath(d, '../a.png'), null);
});

test('présence : visible par les autres, expire, s’efface', (t) => {
  const d = tmp(t);
  const p = store.create(d, { title: 'A' }, 'M');
  store.setPresence(d, p.id, 'poste1aa', 'Marie', 1000);
  assert.deepEqual(store.readPresence(d, 'poste2bb', 2000), { [p.id]: ['Marie'] });
  assert.deepEqual(store.readPresence(d, 'poste1aa', 2000), {});
  assert.deepEqual(store.readPresence(d, 'poste2bb', 1000 + store.PRESENCE_MS + 1), {});
  store.clearPresence(d, 'poste1aa');
  assert.deepEqual(store.readPresence(d, 'poste2bb', 2000), {});
});

test('icône et couverture : enregistrées, historisées, valeurs douteuses refusées', (t) => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'agoa-wiki-'));
  t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  const p = store.create(d, { title: 'A' }, 'M');
  const a = store.saveContent(d, p.id, { title: 'A', doc: p.doc, icon: '🏠', cover: 'couleur:bleu' }, p.rev, 'M').page;
  assert.deepEqual([a.icon, a.cover], ['🏠', 'couleur:bleu']);
  const b = store.saveContent(d, p.id, { title: 'B', doc: p.doc }, a.rev, 'J').page;
  assert.deepEqual([b.icon, b.cover], ['🏠', 'couleur:bleu']);
  assert.equal(store.saveContent(d, p.id, { title: 'B', doc: p.doc, cover: '../secret.png' }, b.rev, 'J').page.cover, '');
  assert.equal(store.restore(d, p.id, store.history(d, p.id)[0].version, 'J').icon, '🏠');
});

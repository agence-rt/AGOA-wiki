'use strict';
/* Pilote la vraie application sur un dossier temporaire. `npm run e2e [dossier de captures] [dossier de .md]` */
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { _electron } = require('playwright-core');
const store = require('../lib/store');
const { importFiles } = require('../lib/importer');

const shots = process.argv[2];
const mdDir = process.argv[3];
const root = path.join(__dirname, '..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'agoa-wiki-e2e-'));
const folder = path.join(tmp, 'wiki');
fs.mkdirSync(folder);

async function launch(profile, settings) {
  const userData = path.join(tmp, profile);
  fs.mkdirSync(userData, { recursive: true });
  if (settings) fs.writeFileSync(path.join(userData, 'settings.json'), JSON.stringify(settings));
  const app = await _electron.launch({ executablePath: require('electron'), args: [root], env: { ...process.env, AGOA_WIKI_USERDATA: userData } });
  const page = await app.firstWindow();
  page.setDefaultTimeout(5000);
  const problems = [];
  page.on('pageerror', (e) => problems.push(e.message));
  page.on('console', (m) => m.type() === 'error' && problems.push(m.text()));
  return { app, page, problems };
}
const shot = async (page, name) => shots && page.screenshot({ path: path.join(shots, name + '.png') });
const pages = () => store.loadAll(folder).pages;
const byTitle = (t) => pages().find((p) => p.title === t);
const until = async (fn, what) => {
  for (let i = 0; i < 80; i++) {
    const v = await fn();
    if (v) return v;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('Attendu : ' + what);
};
const step = (s) => console.log('✔ ' + s);

let s = null;
(async () => {
  s = await launch('neuf');
  await s.page.getByText('Bienvenue dans AGOA WIKI').waitFor();
  await shot(s.page, '1-premier-lancement');
  assert.deepEqual(s.problems, []);
  await s.app.close();
  step('premier lancement : demande le prénom et le dossier');

  const marie = { folder, name: 'Marie', client: 'postemarie1' };
  s = await launch('marie', marie);
  let { app, page } = s;
  await page.locator('#btnFirst').click();
  await page.locator('#title:focus').waitFor();
  await page.keyboard.type('Essai');
  await page.keyboard.press('Enter');
  await page.keyboard.type('/tit');
  await page.locator('#slash button').first().waitFor();
  await page.keyboard.press('Enter');
  await page.keyboard.type('Une partie');
  await page.keyboard.press('Enter');
  await page.keyboard.type('/case');
  await page.keyboard.press('Enter');
  await page.keyboard.type('tapé juste avant de fermer');
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].close());
  await app.waitForEvent('close').catch(() => {});
  const p = byTitle('Essai');
  assert.deepEqual(p.doc.content.slice(0, 2).map((n) => n.type), ['heading', 'taskList']);
  assert.match(JSON.stringify(p.doc), /tapé juste avant de fermer/);
  assert.equal(p.updatedBy, 'Marie');
  assert.ok(!fs.existsSync(path.join(folder, 'presence', 'postemarie1.json')));
  assert.deepEqual(s.problems, []);
  step('menu « / », enregistrement à la fermeture');

  s = await launch('marie', marie);
  ({ app, page } = s);
  await page.locator('#title').waitFor();
  const files = mdDir ? fs.readdirSync(mdDir).filter((f) => f.endsWith('.md')).map((f) => path.join(mdDir, f)) : [];
  if (!files.length) {
    fs.writeFileSync(path.join(tmp, 'a.md'), '# Accueil\nVoir [la suite](page:2 - Suite).\n\n| A | B |\n| --- | --- |\n| 1 | 2 |');
    fs.writeFileSync(path.join(tmp, 'b.md'), '# 2 - Suite\nToiture en zinc');
    files.push(path.join(tmp, 'a.md'), path.join(tmp, 'b.md'));
  }
  importFiles(folder, files, 'JB');
  await page.locator('#nav .open', { hasText: 'Accueil' }).click();
  await page.locator('.tiptap table').first().waitFor();
  await shot(page, '2-accueil');
  step('pages ajoutées par un collègue : apparaissent seules');

  await page.locator('.tiptap a[href^="agoa-wiki:"]').nth(files.length > 2 ? 1 : 0).click();
  await until(async () => /^2 - /.test(await page.locator('#title').inputValue()), 'navigation par lien interne');
  await shot(page, '3-page');
  step('lien interne');

  const cur = pages().find((x) => /^2 - /.test(x.title));
  await page.locator('.tiptap p').first().click();
  await page.keyboard.press('End');
  await page.keyboard.type(' AJOUT DE MARIE');
  store.saveContent(folder, cur.id, { title: cur.title, doc: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'TEXTE DE JB' }] }] } }, cur.rev, 'JB');
  await page.locator('#banner').getByText('en même temps que vous').waitFor();
  const copy = await until(() => pages().find((x) => /version de Marie/.test(x.title)), 'page de Marie');
  assert.match(JSON.stringify(copy.doc), /AJOUT DE MARIE/);
  assert.match(JSON.stringify(store.read(folder, cur.id).doc), /TEXTE DE JB/);
  assert.match(await page.locator('#title').inputValue(), /version de Marie/);
  await shot(page, '4-conflit');
  step('modification simultanée : les deux textes sont gardés');

  await page.locator('#banner button').click();
  await page.locator('#nav .open', { hasText: 'Essai' }).click();
  await page.locator('.tiptap li p').first().click();
  await page.keyboard.press('End');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Enter');
  const png = [...Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64')];
  await page.evaluate((b) => {
    const dt = new DataTransfer();
    dt.items.add(new File([new Uint8Array(b)], 'x.png', { type: 'image/png' }));
    document.querySelector('.tiptap').dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
  }, png);
  await until(() => page.evaluate(() => { const i = document.querySelector('.tiptap img'); return i && i.naturalWidth === 1; }), 'image affichée');
  await until(() => /agoa-img:/.test(JSON.stringify(byTitle('Essai').doc)), 'image enregistrée');
  step('image collée, rangée dans le dossier et affichée');

  const names = () => page.locator('#nav .open').allTextContents();
  const target = page.locator('#nav .row', { hasText: 'Accueil' });
  await page.locator('#nav .row', { hasText: 'Essai' }).dragTo(target, { targetPosition: { x: 90, y: 16 } });
  await until(() => byTitle('Essai').parent === byTitle('Accueil').id, 'page rangée sous Accueil');
  step('glisser-déposer dans l’arborescence');

  await page.locator('#btnFav').click();
  await page.locator('#nav h2', { hasText: 'Favoris' }).waitFor();
  await page.keyboard.press('Control+k');
  await page.locator('.find input').fill(files.length > 2 ? 'echafaudage' : 'ZINC');
  await until(async () => (await page.locator('.hit').count()) === 1 || files.length <= 2, 'un résultat de recherche');
  await shot(page, '5-recherche');
  await page.keyboard.press('Escape');
  step('favoris et recherche sans accents');

  await page.locator('.head').hover();
  await page.locator('#btnAddIcon').click();
  await page.locator('#menu .grid button', { hasText: '🧱' }).click();
  await page.locator('.head').hover();
  await page.locator('#btnAddCover').click();
  await page.locator('#menu .swatches button').nth(5).click();
  await until(() => byTitle('Essai').icon === '🧱' && byTitle('Essai').cover === 'couleur:bleu', 'icône et couverture');
  await page.locator('#nav .row', { hasText: 'Essai' }).first().getByText('🧱').waitFor();
  step('icône et couverture de page');

  const kinds = () => byTitle('Essai').doc.content.map((n) => n.type);
  await page.locator('.tiptap h1').hover();
  await page.locator('#gutterAdd').click();
  await page.locator('#slash button').first().waitFor();
  await page.keyboard.type('encad');
  await page.keyboard.press('Enter');
  await page.keyboard.type('à retenir');
  await until(() => kinds()[1] === 'callout', 'encadré ajouté avec « + »');
  await page.locator('.tiptap .callout').hover();
  await page.locator('#gutterGrip').dragTo(page.locator('.tiptap h1'), { targetPosition: { x: 4, y: 6 } });
  await until(() => kinds()[0] === 'callout' && kinds()[1] === 'heading', 'encadré déplacé au-dessus du titre');
  await page.locator('.tiptap .callout').hover();
  await page.locator('#gutterGrip').click();
  await page.locator('#menu').getByText('Dupliquer').click();
  await until(() => kinds().filter((k) => k === 'callout').length === 2, 'bloc dupliqué');
  await page.locator('.tiptap .callout').first().hover();
  await page.locator('#gutterGrip').click();
  await page.locator('#menu').getByText('Supprimer').click();
  await until(() => kinds().filter((k) => k === 'callout').length === 1, 'bloc supprimé');
  step('poignées : ajouter, déplacer, dupliquer, supprimer un bloc');

  await page.locator('.tiptap .callout p').dblclick();
  await page.locator('#bubble button[title^="Gras"]').click();
  await until(() => /"bold"/.test(JSON.stringify(byTitle('Essai').doc)), 'gras');
  await shot(page, '7-selection');
  await page.locator('#bubble button').first().click();
  await page.locator('#menu').getByText('Titre 2').click();
  await until(() => !kinds().includes('callout'), 'encadré transformé en titre');
  step('barre de sélection : gras, transformer en');

  store.setPresence(folder, byTitle('Essai').id, 'postejb12345', 'JB');
  await page.locator('#state', { hasText: 'JB modifie cette page' }).waitFor();
  store.clearPresence(folder, 'postejb12345');
  step('avertissement quand un collègue modifie la page');

  await page.locator('#owner').fill('Marie');
  await page.locator('#btnReviewed').click();
  await until(() => byTitle('Essai').reviewedAt && byTitle('Essai').owner === 'Marie', 'responsable et relecture');
  store.saveContent(folder, byTitle('Essai').id, { title: 'Essai', doc: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'écrasé' }] }] } }, byTitle('Essai').rev, 'JB');
  await page.locator('.tiptap', { hasText: 'écrasé' }).waitFor();
  await page.locator('#btnMore').click();
  await page.locator('#menu').getByText('Historique').click();
  await page.locator('.versions .item').first().click();
  await page.locator('.preview', { hasText: 'Une partie' }).waitFor();
  await shot(page, '6-historique');
  await page.getByText('Restaurer cette version').click();
  await page.locator('#editor .tiptap', { hasText: 'Une partie' }).waitFor();
  step('responsable, relecture, historique restauré');

  await page.locator('#btnMore').click();
  await page.locator('#menu').getByText('Mettre à la corbeille').click();
  await until(async () => !(await names()).includes('Essai'), 'page à la corbeille');
  await page.locator('#btnTrash').click();
  await page.getByRole('button', { name: 'Restaurer' }).click();
  await until(async () => (await names()).includes('Essai'), 'page restaurée');
  step('corbeille et restauration');

  assert.deepEqual(s.problems, []);
  await app.close();
  console.log('Tout est vérifié.');
})()
  .then(() => 0, async (e) => {
    console.error('✖ ' + (e.stack || e));
    if (s) {
      console.error('Erreurs de la page :', s.problems);
      await shot(s.page, 'echec').catch(() => {});
      await s.app.evaluate(({ app }) => app.exit(1)).catch(() => {});
    }
    return 1;
  })
  .then((code) => {
    try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (e) { /* fichiers encore ouverts */ }
    process.exit(code);
  });

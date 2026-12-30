import '@fontsource/barlow/latin-400.css';
import '@fontsource/barlow/latin-500.css';
import '@fontsource/barlow/latin-600.css';
import '@fontsource/barlow-condensed/latin-600.css';
import '@fontsource/barlow-condensed/latin-700.css';
import '@fontsource/ibm-plex-mono/latin-400.css';
import './style.css';
import { $, h, fold, dateTime } from './dom.js';
import { createEditor, preview, docText } from './editor.js';

const api = window.agoa;
const SAVE_DELAY = 1200;
const PRESENCE_EVERY = 60 * 1000;

let conf = null;
let pages = new Map();
let presence = {};
let cur = null; /* identifiant de la page ouverte */
let rev = ''; /* version sur laquelle on travaille */
let dirty = false;
let saving = null;
let timer = null;
let loadingDoc = false;
let presenceAt = 0;
let editor = null;
const texts = new Map(); /* id -> { rev, text } pour la recherche */
const closed = new Set(JSON.parse(localStorage.getItem('closed') || '[]'));

const name = (p) => (p && p.title) || 'Sans titre';

/* ---------- messages ---------- */
let toastTimer;
function toast(msg) {
  $('toast').textContent = msg;
  $('toast').hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => ($('toast').hidden = true), 4500);
}
function banner(msg, bad) {
  $('banner').hidden = !msg;
  $('banner').className = 'banner' + (bad ? ' bad' : '');
  if (msg) $('banner').replaceChildren(h('span', {}, msg), h('button', { type: 'button', onclick: () => banner('') }, 'Fermer'));
}
const fail = (e) => banner(e && e.message ? e.message : String(e), true);
const run = (fn) => (...a) => Promise.resolve().then(() => fn(...a)).catch(fail);

/* ---------- fenêtres ---------- */
let closeModal = () => {};
function modal(title, build, { wide, locked } = {}) {
  closeModal(null);
  return new Promise((resolve) => {
    const back = document.activeElement;
    const overlay = $('modal');
    const onKey = (e) => {
      if (e.key === 'Escape' && !locked) done(null);
    };
    const done = (v) => {
      closeModal = () => {};
      document.removeEventListener('keydown', onKey);
      overlay.hidden = true;
      overlay.replaceChildren();
      if (back && back.isConnected) back.focus();
      resolve(v);
    };
    closeModal = done;
    const box = h('div', { class: 'box' + (wide ? ' wide' : ''), role: 'dialog', 'aria-modal': 'true', 'aria-label': title }, h('h2', {}, title));
    overlay.onmousedown = (e) => {
      if (e.target === overlay && !locked) done(null);
    };
    document.addEventListener('keydown', onKey);
    build(box, done);
    overlay.replaceChildren(box);
    overlay.hidden = false;
    const first = box.querySelector('input,button');
    if (first) first.focus();
  });
}
const cancel = (done) => h('button', { type: 'button', class: 'btn', onclick: () => done(null) }, 'Annuler');

function askUrl(current) {
  return modal('Lien web', (box, done) => {
    const input = h('input', { type: 'text', placeholder: 'https://…', value: current });
    box.append(
      h('form', { onsubmit: (e) => { e.preventDefault(); done(input.value.trim()); } },
        h('label', {}, 'Adresse (laisser vide pour retirer le lien)', input),
        h('div', { class: 'acts' }, cancel(done), h('button', { class: 'btn primary' }, 'Valider')))
    );
  });
}

function pickPage() {
  return modal('Lien vers une page', (box, done) => {
    const input = h('input', { type: 'text', placeholder: 'Titre de la page' });
    const list = h('div', { class: 'list' });
    const found = () => visible().filter((p) => fold(name(p)).includes(fold(input.value)));
    const draw = () => list.replaceChildren(...found().map((p) => h('button', { type: 'button', class: 'item', onclick: () => done(p) }, name(p))));
    input.addEventListener('input', draw);
    input.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter') return;
      e.preventDefault();
      if (found()[0]) done(found()[0]);
    });
    draw();
    box.append(h('label', {}, 'Rechercher', input), list, h('div', { class: 'acts' }, cancel(done)));
  });
}

/* ---------- arborescence ---------- */
function tree() {
  const kids = new Map();
  for (const p of pages.values()) {
    const parent = p.parent && pages.has(p.parent) ? p.parent : null;
    if (!kids.has(parent)) kids.set(parent, []);
    kids.get(parent).push(p);
  }
  for (const l of kids.values()) l.sort((a, b) => a.order - b.order || a.createdAt - b.createdAt);
  /* Deux déplacements simultanés peuvent former une boucle : ses pages remontent à la racine. */
  const seen = new Set();
  const visit = (id) => (kids.get(id) || []).forEach((p) => { if (!seen.has(p.id)) { seen.add(p.id); visit(p.id); } });
  visit(null);
  for (const p of pages.values()) {
    if (seen.has(p.id)) continue;
    const l = kids.get(p.parent);
    l.splice(l.indexOf(p), 1);
    if (!kids.has(null)) kids.set(null, []);
    kids.get(null).push(p);
    seen.add(p.id);
    visit(p.id);
  }
  return kids;
}
const children = (kids, id) => (kids.get(id) || []).filter((p) => !p.trashed);
function visible() {
  const kids = tree();
  const out = [];
  const visit = (id) => children(kids, id).forEach((p) => { out.push(p); visit(p.id); });
  visit(null);
  return out;
}

const arrow = () => {
  const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  s.setAttribute('viewBox', '0 0 24 24');
  s.setAttribute('width', '14');
  const p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  p.setAttribute('d', 'M9 5l7 7-7 7');
  p.setAttribute('fill', 'none');
  p.setAttribute('stroke', 'currentColor');
  p.setAttribute('stroke-width', '2.5');
  s.append(p);
  return s;
};

let dragged = null;
function zone(e, row) {
  const r = row.getBoundingClientRect();
  const y = (e.clientY - r.top) / r.height;
  return y < 0.28 ? 'before' : y > 0.72 ? 'after' : 'into';
}
function isInside(id, ancestor) {
  const seen = new Set();
  for (let p = id; p && !seen.has(p); p = pages.get(p) && pages.get(p).parent) {
    if (p === ancestor) return true;
    seen.add(p);
  }
  return false;
}

function rowFor(p, kids, inTree) {
  const sub = children(kids, p.id);
  const isOpen = !closed.has(p.id);
  const row = h('div', { class: 'row' + (p.id === cur ? ' on' : ''), draggable: inTree ? 'true' : false },
    inTree && sub.length
      ? h('button', { type: 'button', class: 'tw', 'aria-expanded': String(isOpen), 'aria-label': 'Sous-pages de ' + name(p), onclick: () => toggle(p.id) }, arrow())
      : h('span', { class: 'tw' }),
    h('button', { type: 'button', class: 'open', title: name(p), 'aria-current': p.id === cur ? 'page' : false, onclick: run(() => open(p.id)) }, name(p)),
    inTree ? h('button', { type: 'button', class: 'add', title: 'Ajouter une sous-page', 'aria-label': 'Ajouter une sous-page à ' + name(p), onclick: run(() => create(p.id)) }, '+') : null
  );
  if (!inTree) return row;
  const clear = () => row.classList.remove('before', 'after', 'into');
  row.addEventListener('dragstart', (e) => {
    dragged = p.id;
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', name(p));
  });
  row.addEventListener('dragend', () => (dragged = null));
  row.addEventListener('dragover', (e) => {
    if (!dragged || isInside(p.id, dragged)) return;
    e.preventDefault();
    clear();
    row.classList.add(zone(e, row));
  });
  row.addEventListener('dragleave', clear);
  row.addEventListener('drop', run(async (e) => {
    e.preventDefault();
    const id = dragged;
    const z = zone(e, row);
    clear();
    if (!id || isInside(p.id, id)) return;
    if (z === 'into') {
      closed.delete(p.id);
      await api.move(id, p.id, null);
    } else {
      const parent = p.parent && pages.has(p.parent) ? p.parent : null;
      const sib = children(kids, parent).filter((x) => x.id !== id);
      await api.move(id, parent, sib.findIndex((x) => x.id === p.id) + (z === 'after' ? 1 : 0));
    }
    await reload();
  }));
  return row;
}

function toggle(id) {
  if (closed.has(id)) closed.delete(id);
  else closed.add(id);
  localStorage.setItem('closed', JSON.stringify([...closed]));
  drawNav();
}

const textOf = (p) => {
  const t = texts.get(p.id);
  if (t && t.rev === p.rev) return t.text;
  const text = docText(p.doc).replace(/\s+/g, ' ').trim();
  texts.set(p.id, { rev: p.rev, text });
  return text;
};

function drawNav() {
  const q = fold($('search').value.trim());
  const nav = $('nav');
  const top = nav.scrollTop;
  if (q) {
    const words = q.split(/\s+/);
    const hits = visible()
      .map((p) => ({ p, title: fold(name(p)), text: textOf(p) }))
      .filter((x) => words.every((w) => x.title.includes(w) || fold(x.text).includes(w)))
      .sort((a, b) => b.title.includes(q) - a.title.includes(q));
    nav.replaceChildren(
      ...(hits.length
        ? hits.map(({ p, text }) => {
            const at = Math.max(0, fold(text).indexOf(words[0]) - 30);
            const cut = text.slice(at, at + 90);
            return h('button', { type: 'button', class: 'hit' + (p.id === cur ? ' on' : ''), onclick: run(() => open(p.id)) }, name(p), h('small', {}, (at ? '…' : '') + cut));
          })
        : [h('p', { class: 'none' }, 'Aucune page ne contient « ' + $('search').value.trim() + ' ».')])
    );
    return;
  }
  const kids = tree();
  const list = (id) => h('ul', {}, children(kids, id).map((p) => h('li', {}, rowFor(p, kids, true), !closed.has(p.id) && children(kids, p.id).length ? list(p.id) : null)));
  const shown = new Set(visible().map((p) => p.id));
  const favs = conf.favorites.filter((id) => shown.has(id)).map((id) => pages.get(id));
  nav.replaceChildren(
    ...(favs.length ? [h('h2', {}, 'Favoris'), h('ul', {}, favs.map((p) => h('li', {}, rowFor(p, kids, false))))] : []),
    h('h2', {}, 'Pages'),
    list(null)
  );
  nav.scrollTop = top;
}

/* ---------- page ouverte ---------- */
function drawHead() {
  const p = pages.get(cur);
  $('page').hidden = !p;
  $('empty').hidden = !!p;
  if (!p) return;
  const trail = [];
  const seen = new Set([p.id]);
  for (let x = pages.get(p.parent); x && !seen.has(x.id); x = pages.get(x.parent)) {
    seen.add(x.id);
    trail.unshift(x);
  }
  $('crumbs').replaceChildren(...trail.flatMap((x) => [h('button', { type: 'button', onclick: run(() => open(x.id)) }, name(x)), ' / ']), name(p));
  const fav = conf.favorites.includes(p.id);
  $('btnFav').textContent = (fav ? '★' : '☆') + ' Favori';
  $('btnFav').setAttribute('aria-pressed', String(fav));
  $('updated').textContent = p.updatedAt ? 'Modifiée le ' + dateTime(p.updatedAt) + (p.updatedBy ? ' par ' + p.updatedBy : '') : '';
  const others = presence[p.id];
  $('state').textContent = others ? others.join(', ') + ' modifie cette page' : dirty || saving ? 'Enregistrement…' : 'Enregistré';
}
function growTitle() {
  $('title').style.height = 'auto';
  $('title').style.height = $('title').scrollHeight + 'px';
}
function show(p, keepScroll) {
  loadingDoc = true;
  rev = p.rev;
  $('title').value = p.title;
  $('owner').value = p.owner;
  $('reviewed').value = p.reviewedAt;
  try {
    editor.commands.setContent(p.doc, { emitUpdate: false });
  } finally {
    loadingDoc = false;
  }
  if (!keepScroll) document.querySelector('.sheet').scrollTop = 0;
}
async function open(id) {
  if (id === cur) return;
  if (!(await flush())) return;
  const p = pages.get(id);
  if (!p) return toast('Cette page n’existe plus.');
  cur = id;
  presenceAt = 0;
  api.presence(null).catch(() => {});
  $('page').hidden = false;
  show(p);
  drawHead();
  growTitle();
  drawNav();
  conf.lastPage = id;
  api.prefs({ lastPage: id }).catch(() => {});
}

function changed() {
  if (loadingDoc || !cur) return;
  dirty = true;
  clearTimeout(timer);
  timer = setTimeout(run(flush), SAVE_DELAY);
  if (Date.now() - presenceAt > PRESENCE_EVERY) {
    presenceAt = Date.now();
    api.presence(cur).catch(() => {});
  }
  drawHead();
}

/* Enregistre ce qui ne l'est pas encore. Renvoie false si cela a échoué. */
async function flush() {
  clearTimeout(timer);
  while (saving) await saving;
  if (!dirty || !cur) return true;
  let ok = true;
  saving = (async () => {
    const id = cur;
    dirty = false;
    try {
      const r = await api.save(id, { title: $('title').value, doc: editor.getJSON(), owner: $('owner').value, reviewedAt: $('reviewed').value }, rev);
      pages.set(r.page.id, r.page);
      if (r.conflict) {
        /* Un collègue a enregistré entre-temps : mon texte continue dans sa propre page. */
        pages.set(r.copy.id, r.copy);
        cur = r.copy.id;
        rev = r.copy.rev;
        $('title').value = r.copy.title;
        growTitle();
        banner((r.page.updatedBy || 'Un collègue') + ' a modifié « ' + name(r.page) + ' » en même temps que vous. Votre version est gardée ici, dans une page à part : reprenez ce qui manque, puis mettez l’une des deux à la corbeille.');
      } else rev = r.page.rev;
    } catch (e) {
      dirty = true;
      ok = false;
      timer = setTimeout(run(flush), 10000);
      banner('Enregistrement impossible : ' + e.message + ' Nouvel essai dans 10 secondes.', true);
    }
  })();
  await saving;
  saving = null;
  drawHead();
  drawNav();
  if (ok && dirty) return flush();
  return ok;
}

async function create(parent) {
  if (!(await flush())) return;
  const p = await api.create({ title: '', parent: parent || null });
  pages.set(p.id, p);
  if (parent) closed.delete(parent);
  $('search').value = '';
  await open(p.id);
  $('title').focus();
}

async function reload() {
  const d = await api.load();
  /* une page en cours d'enregistrement garde sa version locale */
  const mine = cur && (dirty || saving) ? pages.get(cur) : null;
  pages = new Map(d.pages.map((p) => [p.id, p]));
  presence = d.presence;
  if (mine && !pages.has(mine.id)) pages.set(mine.id, mine);
  if (d.errors.length) banner(d.errors.join(' '), true);
  const p = pages.get(cur);
  if (cur && !p) cur = null;
  else if (p && !dirty && !saving && p.rev !== rev) {
    show(p, true);
    growTitle();
    toast((p.updatedBy || 'Un collègue') + ' vient de mettre cette page à jour.');
  }
  drawHead();
  drawNav();
}

/* ---------- actions ---------- */
async function trashPage() {
  if (!(await flush())) return;
  const p = pages.get(cur);
  if (!p) return;
  pages.set(p.id, await api.trash(p.id, true));
  const next = visible()[0];
  cur = null;
  if (next) await open(next.id);
  else {
    drawHead();
    drawNav();
  }
  toast('« ' + name(p) + ' » est dans la corbeille, avec ses sous-pages.');
}

const showTrash = () =>
  modal('Corbeille', (box, done) => {
    const list = [...pages.values()].filter((p) => p.trashed).sort((a, b) => b.updatedAt - a.updatedAt);
    box.append(
      h('p', {}, list.length ? 'Rien n’est effacé définitivement : une page restaurée reprend sa place, avec ses sous-pages.' : 'La corbeille est vide.'),
      list.length
        ? h('div', { class: 'list' }, list.map((p) =>
            h('div', { class: 'item' }, h('span', {}, name(p)), h('button', { type: 'button', class: 'btn small', onclick: run(async () => {
              await api.trash(p.id, false);
              done(null);
              await reload();
              await open(p.id);
            }) }, 'Restaurer'))))
        : '',
      h('div', { class: 'acts' }, h('button', { type: 'button', class: 'btn', onclick: () => done(null) }, 'Fermer'))
    );
  });

async function showHistory() {
  if (!(await flush())) return;
  const id = cur;
  const list = await api.history(id);
  await modal('Historique', (box, done) => {
    if (!list.length) {
      box.append(h('p', {}, 'Pas encore de version précédente.'), h('div', { class: 'acts' }, h('button', { type: 'button', class: 'btn', onclick: () => done(null) }, 'Fermer')));
      return;
    }
    const view = h('div', { class: 'preview' }, 'Choisissez une version pour la voir.');
    let picked = null;
    const restore = h('button', { type: 'button', class: 'btn primary', disabled: true, onclick: run(async () => {
      const p = await api.restore(id, picked);
      pages.set(p.id, p);
      show(p);
      growTitle();
      drawHead();
      drawNav();
      done(null);
      toast('Version restaurée. La précédente reste dans l’historique.');
    }) }, 'Restaurer cette version');
    const items = list.map((v) => {
      const b = h('button', { type: 'button', class: 'item', onclick: run(async () => {
        const full = await api.version(id, v.version);
        picked = v.version;
        restore.disabled = false;
        items.forEach((x) => x.classList.toggle('on', x === b));
        const body = h('div', {});
        view.replaceChildren(h('h2', {}, name(full)), body);
        preview(body, full.doc);
      }) }, h('span', {}, dateTime(v.updatedAt), h('br'), h('small', {}, v.updatedBy)));
      return b;
    });
    box.append(h('div', { class: 'versions' }, h('div', { class: 'list' }, items), view), h('div', { class: 'acts' }, h('button', { type: 'button', class: 'btn', onclick: () => done(null) }, 'Fermer'), restore));
  }, { wide: true });
}

/* Prénom et dossier : au premier lancement, puis dans « Réglages ». */
function setup(first) {
  return modal(first ? 'Bienvenue dans AGOA WIKI' : 'Réglages', (box, done) => {
    const who = h('input', { type: 'text', maxlength: '80', value: conf.name });
    const err = h('p', { class: 'err', role: 'alert', hidden: true });
    const where = h('div', { class: 'path' });
    const draw = () => (where.textContent = conf.folder || conf.suggestedFolder || 'Aucun dossier choisi');
    const guard = (fn) => () => fn().catch((e) => { err.textContent = e.message; err.hidden = false; });
    draw();
    const submit = guard(async () => {
      conf = await api.setName(who.value);
      if (!conf.folder) {
        if (!conf.suggestedFolder) throw new Error('Choisissez le dossier du wiki.');
        conf = await api.useFolder(conf.suggestedFolder);
      }
      done(true);
    });
    box.append(
      h('form', { onsubmit: (e) => { e.preventDefault(); submit(); } },
        h('label', {}, 'Votre prénom, affiché sur les pages que vous modifiez', who),
        h('p', {}, 'Dossier du wiki. Toute l’équipe doit choisir le même, dans Dropbox.'),
        where,
        h('button', { type: 'button', class: 'btn small', onclick: guard(async () => {
          if (!first && !(await flush())) return;
          const r = await api.chooseFolder();
          if (r) { conf = r; draw(); }
        }) }, 'Parcourir'),
        err,
        first ? null : h('p', { style: 'margin-top:16px' }, 'Version ' + conf.version + ' · ',
          h('button', { type: 'button', class: 'lnk', onclick: guard(async () => toast(await api.checkUpdate())) }, 'Rechercher une mise à jour'), ' · ',
          h('button', { type: 'button', class: 'lnk', onclick: guard(() => api.showFolder()) }, 'Ouvrir le dossier')),
        h('div', { class: 'acts' }, first ? null : cancel(done), h('button', { class: 'btn primary' }, first ? 'Commencer' : 'Enregistrer')))
    );
  }, { locked: first });
}

/* ---------- démarrage ---------- */
async function start() {
  conf = await api.settings();
  if (!conf.ready) await setup(true);
  $('app').hidden = false;
  editor = createEditor({
    element: $('editor'),
    toolbar: $('tools'),
    tableTools: $('tableTools'),
    slash: $('slash'),
    onChange: changed,
    pickPage,
    askUrl,
    addImage: api.addImage,
    chooseImage: api.chooseImage,
    onError: fail,
    onOpenLink: run((href) => (href.startsWith('agoa-wiki:') ? open(href.slice(10)) : api.openExternal(href))),
  });
  await reload();
  const last = pages.get(conf.lastPage);
  const firstPage = last && !last.trashed ? last : visible()[0];
  if (firstPage) await open(firstPage.id);

  $('title').addEventListener('input', () => { growTitle(); changed(); });
  $('title').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); editor.commands.setTextSelection(1); editor.view.focus(); }
  });
  $('owner').addEventListener('input', changed);
  $('reviewed').addEventListener('input', changed);
  $('btnReviewed').onclick = () => {
    const d = new Date();
    $('reviewed').value = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
    changed();
  };
  $('btnNew').onclick = $('btnFirst').onclick = run(() => create(null));
  $('btnSub').onclick = run(() => create(cur));
  $('btnDelete').onclick = run(trashPage);
  $('btnHistory').onclick = run(showHistory);
  $('btnTrash').onclick = run(showTrash);
  $('btnFav').onclick = run(async () => {
    conf.favorites = conf.favorites.includes(cur) ? conf.favorites.filter((x) => x !== cur) : conf.favorites.concat(cur);
    drawHead();
    drawNav();
    await api.prefs({ favorites: conf.favorites });
  });
  $('btnImport').onclick = run(async () => {
    if (!(await flush())) return;
    const ids = await api.importMarkdown();
    if (!ids.length) return;
    await reload();
    await open(ids[0]);
    toast(ids.length + (ids.length > 1 ? ' pages importées.' : ' page importée.'));
  });
  $('btnSettings').onclick = run(async () => {
    const before = conf.folder;
    await setup(false);
    if (conf.folder !== before) {
      cur = null;
      await reload();
      if (visible()[0]) await open(visible()[0].id);
    }
  });
  $('search').addEventListener('input', drawNav);
  $('search').addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { $('search').value = ''; drawNav(); }
    if (e.key === 'Enter') { const b = $('nav').querySelector('.hit'); if (b) b.click(); }
  });
  document.addEventListener('keydown', (e) => {
    if (!(e.ctrlKey || e.metaKey) || !$('modal').hidden) return;
    if (e.key === 'k') { e.preventDefault(); $('search').focus(); $('search').select(); }
    if (e.key === 's') { e.preventDefault(); run(flush)(); }
  });
  api.onChanged(run(reload));
  setInterval(run(async () => { if (Object.keys(presence).length) await reload(); }), PRESENCE_EVERY);
}
api.onFlush(() => (editor ? flush() : true));
start().catch(fail);

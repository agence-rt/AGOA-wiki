'use strict';
/*
 * Stockage du wiki dans un dossier Dropbox partagé.
 *
 *   pages/<id>.json               une page par fichier : deux pages différentes ne se gênent jamais
 *   historique/<id>/<version>.json versions précédentes
 *   images/<empreinte>.<ext>      images collées dans les pages
 *   presence/<poste>.json         « Marie modifie la page X » (expire tout seul)
 *
 * `rev` change à chaque enregistrement du contenu. Si la page a changé depuis que
 * l'utilisateur l'a ouverte, son texte devient une nouvelle page : rien n'est écrasé.
 * Déplacer une page ne touche pas à `rev`.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ID_RE = /^[a-z0-9]{8,40}$/;
const VERSION_RE = /^\d{13}-[a-z0-9]{1,40}$/;
const IMAGE_RE = /^[a-f0-9]{32}\.(png|jpg|gif|webp)$/;
const CONFLICT_RE = /^([a-z0-9]{8,40}) \(.*(conflict|conflit).*\)\.json$/i;
const HISTORY_GAP_MS = 10 * 60 * 1000;
const PRESENCE_MS = 3 * 60 * 1000;
const MAX_IMAGE = 15 * 1024 * 1024;

const newId = () => crypto.randomBytes(8).toString('hex');
const emptyDoc = () => ({ type: 'doc', content: [{ type: 'paragraph' }] });
const checkId = (id) => {
  if (typeof id !== 'string' || !ID_RE.test(id)) throw new Error('Identifiant de page invalide.');
  return id;
};
const pagesDir = (dir) => path.join(dir, 'pages');
const pageFile = (dir, id) => path.join(pagesDir(dir), checkId(id) + '.json');
const historyDir = (dir, id) => path.join(dir, 'historique', checkId(id));
const cleanTitle = (t) => String(t == null ? '' : t).replace(/\s+/g, ' ').trim().slice(0, 200);
const cleanText = (t, n) => String(t == null ? '' : t).trim().slice(0, n);
/* Couverture : une image du dossier `images`, ou une couleur unie (`couleur:bleu`). */
const cleanCover = (c) => (typeof c === 'string' && (IMAGE_RE.test(c) || /^couleur:[a-z]{3,12}$/.test(c)) ? c : '');
const listFiles = (d) => {
  try {
    return fs.readdirSync(d);
  } catch (e) {
    if (e.code === 'ENOENT') return [];
    throw e;
  }
};

function sleep(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

/* Écrit à côté puis renomme : jamais de fichier à moitié écrit. Dropbox peut verrouiller
   le fichier un court instant, d'où les nouvelles tentatives. */
function writeJson(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = file + '.tmp-' + process.pid + '-' + Date.now();
  fs.writeFileSync(tmp, JSON.stringify(data, null, 1), 'utf8');
  for (let i = 0; ; i++) {
    try {
      fs.renameSync(tmp, file);
      return;
    } catch (e) {
      if (i >= 6) {
        fs.rmSync(tmp, { force: true });
        throw e;
      }
      sleep(60 * (i + 1));
    }
  }
}

function parsePage(file, id) {
  let p;
  try {
    p = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
  } catch (e) {
    if (e.code === 'ENOENT') throw Object.assign(new Error('Cette page n’existe plus.'), { code: 'ENOENT' });
    throw new Error('Page illisible : ' + path.basename(file) + '. Le fichier n’a pas été modifié.');
  }
  if (!p || typeof p !== 'object' || !p.doc || p.doc.type !== 'doc') {
    throw new Error('Page illisible : ' + path.basename(file) + '. Le fichier n’a pas été modifié.');
  }
  return {
    id,
    title: cleanTitle(p.title),
    parent: typeof p.parent === 'string' && ID_RE.test(p.parent) && p.parent !== id ? p.parent : null,
    order: Number.isFinite(p.order) ? p.order : 0,
    icon: cleanText(p.icon, 16),
    cover: cleanCover(p.cover),
    doc: p.doc,
    owner: cleanText(p.owner, 80),
    reviewedAt: /^\d{4}-\d\d-\d\d$/.test(p.reviewedAt) ? p.reviewedAt : '',
    trashed: !!p.trashed,
    rev: String(p.rev || ''),
    createdAt: Number(p.createdAt) || 0,
    updatedAt: Number(p.updatedAt) || 0,
    updatedBy: cleanText(p.updatedBy, 80),
  };
}

const read = (dir, id) => parsePage(pageFile(dir, id), id);
const write = (dir, page) => {
  writeJson(pageFile(dir, page.id), page);
  return page;
};

/* Une copie en conflit de Dropbox devient une page à part. Son identifiant est calculé :
   deux postes qui la traitent en même temps créent le même fichier, pas deux pages. */
function absorbConflicts(dir) {
  for (const name of listFiles(pagesDir(dir))) {
    const m = CONFLICT_RE.exec(name);
    if (!m) continue;
    const file = path.join(pagesDir(dir), name);
    try {
      const other = parsePage(file, m[1].toLowerCase());
      let same = false;
      try {
        const cur = read(dir, other.id);
        same = sameContent(cur, other);
      } catch (e) {
        /* original absent ou illisible : on garde la copie */
      }
      if (!same) {
        const id = crypto.createHash('sha256').update(name + other.rev).digest('hex').slice(0, 16);
        write(dir, Object.assign(other, { id, title: cleanTitle(other.title + ' (version en conflit)'), order: other.order + 0.5 }));
      }
      fs.renameSync(file, file + '.fusionne');
    } catch (e) {
      /* copie illisible ou en cours de synchronisation : laissée telle quelle */
    }
  }
}

function loadAll(dir) {
  absorbConflicts(dir);
  const pages = [];
  const errors = [];
  for (const name of listFiles(pagesDir(dir))) {
    const m = /^([a-z0-9]{8,40})\.json$/.exec(name);
    if (!m) continue;
    try {
      pages.push(read(dir, m[1]));
    } catch (e) {
      if (e.code !== 'ENOENT') errors.push(e.message);
    }
  }
  return { pages, errors };
}

const siblings = (pages, parent, except) =>
  pages.filter((p) => (p.parent || null) === (parent || null) && p.id !== except && !p.trashed).sort((a, b) => a.order - b.order);

function create(dir, { title, parent, doc, owner, icon } = {}, who, now = Date.now()) {
  const sib = siblings(loadAll(dir).pages, parent || null);
  return write(dir, {
    id: newId(),
    title: cleanTitle(title),
    parent: parent ? checkId(parent) : null,
    order: sib.length ? sib[sib.length - 1].order + 1 : 0,
    icon: cleanText(icon, 16),
    cover: '',
    doc: doc || emptyDoc(),
    owner: cleanText(owner, 80),
    reviewedAt: '',
    trashed: false,
    rev: newId(),
    createdAt: now,
    updatedAt: now,
    updatedBy: cleanText(who, 80),
  });
}

function sameContent(a, b) {
  return a.title === b.title && a.icon === b.icon && a.cover === b.cover && a.owner === b.owner && a.reviewedAt === b.reviewedAt && JSON.stringify(a.doc) === JSON.stringify(b.doc);
}

/* Garde la version précédente, au plus une toutes les 10 minutes pour un même auteur. */
function snapshot(dir, page, who, now, force) {
  const last = history(dir, page.id)[0];
  if (!force && last && page.updatedBy === who && now - last.savedAt < HISTORY_GAP_MS) return;
  writeJson(path.join(historyDir(dir, page.id), String(now).padStart(13, '0') + '-' + newId() + '.json'), Object.assign({}, page, { savedAt: now }));
}

function saveContent(dir, id, content, baseRev, who, now = Date.now()) {
  const cur = read(dir, id);
  if (!content || !content.doc || content.doc.type !== 'doc') throw new Error('Contenu de page invalide.');
  const by = cleanText(who, 80);
  const next = Object.assign({}, cur, {
    title: cleanTitle(content.title),
    icon: content.icon === undefined ? cur.icon : cleanText(content.icon, 16),
    cover: content.cover === undefined ? cur.cover : cleanCover(content.cover),
    doc: content.doc,
    owner: content.owner === undefined ? cur.owner : cleanText(content.owner, 80),
    reviewedAt: content.reviewedAt === undefined ? cur.reviewedAt : /^\d{4}-\d\d-\d\d$/.test(content.reviewedAt) ? content.reviewedAt : '',
  });
  if (sameContent(cur, next)) return { page: cur, conflict: false, copy: null };
  if (cur.rev !== baseRev) {
    const copy = write(dir, Object.assign(next, {
      id: newId(),
      title: cleanTitle((next.title || 'Sans titre') + ' (version de ' + (by || 'un collègue') + ')'),
      order: cur.order + 0.5,
      trashed: false,
      rev: newId(),
      createdAt: now,
      updatedAt: now,
      updatedBy: by,
    }));
    return { page: cur, conflict: true, copy };
  }
  snapshot(dir, cur, by, now, false);
  return { page: write(dir, Object.assign(next, { rev: newId(), updatedAt: now, updatedBy: by })), conflict: false, copy: null };
}

function move(dir, id, parent, index) {
  const { pages } = loadAll(dir);
  const byId = new Map(pages.map((p) => [p.id, p]));
  const page = byId.get(checkId(id));
  if (!page) throw new Error('Cette page n’existe plus.');
  const target = parent ? checkId(parent) : null;
  if (target && !byId.has(target)) throw new Error('La page de destination n’existe plus.');
  const seen = new Set();
  for (let p = target; p && !seen.has(p); p = byId.get(p) ? byId.get(p).parent : null) {
    if (p === id) throw new Error('Une page ne peut pas être rangée dans sa propre sous-page.');
    seen.add(p);
  }
  const sib = siblings(pages, target, id);
  const at = Math.max(0, Math.min(Number.isInteger(index) ? index : sib.length, sib.length));
  const before = sib[at - 1];
  const after = sib[at];
  const order = before && after ? (before.order + after.order) / 2 : before ? before.order + 1 : after ? after.order - 1 : 0;
  const stuck = (before && order <= before.order) || (after && order >= after.order);
  if (stuck) {
    /* plus de place entre deux voisins : on renumérote */
    sib.splice(at, 0, page);
    sib.forEach((p, i) => write(dir, Object.assign(read(dir, p.id), p.id === id ? { parent: target, order: i } : { order: i })));
    return read(dir, id);
  }
  return write(dir, Object.assign(read(dir, id), { parent: target, order }));
}

function setTrashed(dir, id, trashed) {
  return write(dir, Object.assign(read(dir, id), { trashed: !!trashed }));
}

function history(dir, id) {
  return listFiles(historyDir(dir, id))
    .filter((n) => n.endsWith('.json') && VERSION_RE.test(n.slice(0, -5)))
    .sort()
    .reverse()
    .map((n) => ({ version: n.slice(0, -5), savedAt: Number(n.slice(0, 13)) }));
}

function readVersion(dir, id, version) {
  if (typeof version !== 'string' || !VERSION_RE.test(version)) throw new Error('Version invalide.');
  return parsePage(path.join(historyDir(dir, id), version + '.json'), id);
}

function restore(dir, id, version, who, now = Date.now()) {
  const old = readVersion(dir, id, version);
  const cur = read(dir, id);
  snapshot(dir, cur, cleanText(who, 80), now, true);
  return write(dir, Object.assign(cur, {
    title: old.title, icon: old.icon, cover: old.cover, doc: old.doc, owner: old.owner, reviewedAt: old.reviewedAt,
    rev: newId(), updatedAt: now, updatedBy: cleanText(who, 80),
  }));
}

/* ---------- images ---------- */
const SIGNATURES = {
  png: (b) => b.length > 8 && b.readUInt32BE(0) === 0x89504e47,
  jpg: (b) => b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff,
  gif: (b) => b.length > 6 && b.toString('latin1', 0, 4) === 'GIF8',
  webp: (b) => b.length > 12 && b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP',
};

function addImage(dir, bytes, ext) {
  const buf = Buffer.from(bytes);
  const e = String(ext || '').toLowerCase().replace('jpeg', 'jpg');
  if (!Object.hasOwn(SIGNATURES, e) || !SIGNATURES[e](buf)) throw new Error('Image non reconnue. Formats acceptés : PNG, JPG, GIF, WebP.');
  if (buf.length > MAX_IMAGE) throw new Error('Image trop lourde (15 Mo au maximum).');
  const name = crypto.createHash('sha256').update(buf).digest('hex').slice(0, 32) + '.' + e;
  const file = path.join(dir, 'images', name);
  if (!fs.existsSync(file)) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, buf);
  }
  return name;
}

const imagePath = (dir, name) => (typeof name === 'string' && IMAGE_RE.test(name) ? path.join(dir, 'images', name) : null);

/* ---------- présence ---------- */
const presenceFile = (dir, client) => path.join(dir, 'presence', checkId(client) + '.json');

function setPresence(dir, pageId, client, name, now = Date.now()) {
  writeJson(presenceFile(dir, client), { page: checkId(pageId), name: cleanText(name, 80), at: now });
}

function clearPresence(dir, client) {
  fs.rmSync(presenceFile(dir, client), { force: true });
}

function readPresence(dir, client, now = Date.now()) {
  const out = {};
  for (const n of listFiles(path.join(dir, 'presence'))) {
    if (!/^[a-z0-9]{8,40}\.json$/.test(n) || n === client + '.json') continue;
    try {
      const p = JSON.parse(fs.readFileSync(path.join(dir, 'presence', n), 'utf8'));
      if (ID_RE.test(p.page) && Math.abs(now - p.at) <= PRESENCE_MS) (out[p.page] = out[p.page] || []).push(cleanText(p.name, 80));
    } catch (e) {
      /* fichier en cours d'écriture */
    }
  }
  return out;
}

module.exports = {
  PRESENCE_MS, newId, loadAll, read, create, saveContent, move, setTrashed, history, readVersion, restore,
  addImage, imagePath, setPresence, clearPresence, readPresence,
};

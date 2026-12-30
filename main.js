'use strict';
const { app, nativeTheme, BrowserWindow, ipcMain, dialog, shell, Menu, protocol, net } = require('electron');
const path = require('path');
const fs = require('fs');
const { pathToFileURL } = require('url');
const store = require('./lib/store');
const { importFiles } = require('./lib/importer');

/* Dossier de réglages séparé pour les tests automatiques (jamais dans la version installée). */
if (!app.isPackaged && process.env.AGOA_WIKI_USERDATA) app.setPath('userData', process.env.AGOA_WIKI_USERDATA);

let win = null;
let watcher = null;
let debounce = null;
let updater = null;
let updateReady = false;
let closing = false;

/* ---------- réglages du poste ---------- */
const settingsFile = () => path.join(app.getPath('userData'), 'settings.json');
let settings = null;

function loadSettings() {
  let s = {};
  try {
    s = JSON.parse(fs.readFileSync(settingsFile(), 'utf8')) || {};
  } catch (e) {
    /* premier lancement */
  }
  settings = {
    folder: typeof s.folder === 'string' ? s.folder : '',
    name: typeof s.name === 'string' ? s.name : '',
    client: /^[a-z0-9]{8,40}$/.test(s.client) ? s.client : store.newId(),
    favorites: Array.isArray(s.favorites) ? s.favorites.filter((x) => typeof x === 'string') : [],
    lastPage: typeof s.lastPage === 'string' ? s.lastPage : '',
  };
}

function saveSettings(patch) {
  Object.assign(settings, patch);
  fs.mkdirSync(path.dirname(settingsFile()), { recursive: true });
  fs.writeFileSync(settingsFile(), JSON.stringify(settings, null, 2), 'utf8');
}

/* Dossier proposé au premier lancement : …\09 - BDD\AGOA\WIKI, si ce dossier AGOA existe dans la Dropbox. */
function suggestFolder() {
  const roots = [];
  for (const base of [process.env.APPDATA, process.env.LOCALAPPDATA].filter(Boolean)) {
    try {
      const info = JSON.parse(fs.readFileSync(path.join(base, 'Dropbox', 'info.json'), 'utf8'));
      for (const v of Object.values(info)) if (v && v.path) roots.push(v.path, path.dirname(v.path));
    } catch (e) {
      /* Dropbox absent */
    }
  }
  for (const r of roots) {
    let subs = [];
    try {
      subs = fs.readdirSync(r, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => path.join(r, e.name));
    } catch (e) {
      continue;
    }
    for (const d of [r, ...subs]) {
      const agoa = path.join(d, '09 - BDD', 'AGOA');
      if (fs.existsSync(agoa)) return path.join(agoa, 'WIKI');
    }
  }
  return '';
}

const describe = () => ({
  folder: settings.folder,
  name: settings.name,
  favorites: settings.favorites,
  lastPage: settings.lastPage,
  version: app.getVersion(),
  ready: !!(settings.folder && settings.name),
  suggestedFolder: settings.folder || suggestFolder(),
});

function dir() {
  if (!settings.folder) throw new Error('Choisissez d’abord le dossier du wiki.');
  if (!fs.existsSync(settings.folder)) throw new Error('Le dossier du wiki est introuvable : ' + settings.folder + '. Vérifiez que Dropbox est démarré.');
  return settings.folder;
}

/* ---------- suivi des changements faits par les collègues ---------- */
function watchData() {
  if (watcher) watcher.close();
  watcher = null;
  if (!settings.folder) return;
  try {
    watcher = fs.watch(settings.folder, { recursive: true, persistent: false }, (_e, name) => {
      if (name && /(^|[\\/])(historique|images)([\\/]|$)|\.tmp-/.test(name)) return;
      clearTimeout(debounce);
      debounce = setTimeout(() => {
        if (win && !win.isDestroyed()) win.webContents.send('data:changed');
      }, 500);
    });
    watcher.on('error', () => {});
  } catch (e) {
    /* dossier inaccessible : pas de suivi en direct */
  }
}

/* ---------- mises à jour : Releases GitHub, comme AGOA CG ---------- */
function initUpdater() {
  if (!app.isPackaged) return;
  try {
    updater = require('electron-updater').autoUpdater;
    updater.autoDownload = true;
    updater.autoInstallOnAppQuit = true;
    updater.on('update-downloaded', async (info) => {
      updateReady = true;
      const r = await dialog.showMessageBox(win, {
        type: 'info',
        buttons: ['Redémarrer maintenant', 'Plus tard'],
        defaultId: 0,
        cancelId: 1,
        title: 'Mise à jour AGOA WIKI',
        message: 'La version ' + info.version + ' est prête.',
        detail: 'Redémarrez pour l’installer, ou continuez : elle s’installera à la fermeture.',
      });
      if (r.response === 0 && (await flushWindow())) {
        closing = true;
        updater.quitAndInstall(false, true);
      }
    });
    updater.on('error', (err) => console.warn('Mise à jour :', err && err.message));
    updater.checkForUpdates().catch(() => {});
  } catch (e) {
    updater = null;
  }
}

/* ---------- fenêtre ---------- */
let flushWaiter = null;
/* Demande à la fenêtre d'enregistrer. Renvoie false si l'enregistrement a échoué. */
function flushWindow() {
  if (!win || win.isDestroyed()) return Promise.resolve(true);
  return new Promise((resolve) => {
    const t = setTimeout(() => done(false), 5000);
    const done = (ok) => {
      clearTimeout(t);
      flushWaiter = null;
      resolve(ok);
    };
    flushWaiter = done;
    win.webContents.send('app:flush');
  });
}

function openExternal(url) {
  if (typeof url === 'string' && /^(https?:\/\/|mailto:)/i.test(url)) shell.openExternal(url);
}

/* Boutons Windows posés sur la barre du haut, aux couleurs de la page. */
const overlay = () => ({ height: 43, color: nativeTheme.shouldUseDarkColors ? '#191919' : '#FFFFFF', symbolColor: nativeTheme.shouldUseDarkColors ? '#9B9B9B' : '#73726E' });
nativeTheme.on('updated', () => {
  if (win && !win.isDestroyed()) win.setTitleBarOverlay(overlay());
});

function createWindow() {
  win = new BrowserWindow({
    width: 1320,
    height: 900,
    minWidth: 720,
    minHeight: 520,
    show: false,
    title: 'AGOA WIKI',
    titleBarStyle: 'hidden',
    titleBarOverlay: overlay(),
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#191919' : '#FFFFFF',
    icon: path.join(__dirname, 'build', 'icon.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: true,
    },
  });
  win.once('ready-to-show', () => win.show());
  win.webContents.session.setPermissionRequestHandler((_wc, _p, cb) => cb(false));
  win.webContents.setWindowOpenHandler(({ url }) => {
    openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  win.webContents.on('context-menu', (_e, p) => {
    const items = p.dictionarySuggestions.slice(0, 5).map((s) => ({ label: s, click: () => win.webContents.replaceMisspelling(s) }));
    if (items.length) items.push({ type: 'separator' });
    if (p.isEditable) items.push({ role: 'cut', label: 'Couper' });
    if (p.selectionText || p.isEditable) items.push({ role: 'copy', label: 'Copier' });
    if (p.isEditable) items.push({ role: 'paste', label: 'Coller' });
    if (items.length) Menu.buildFromTemplate(items).popup({ window: win });
  });
  win.on('close', async (e) => {
    if (closing) return;
    e.preventDefault();
    let ok = await flushWindow();
    if (!ok) {
      const r = await dialog.showMessageBox(win, {
        type: 'warning',
        buttons: ['Rester', 'Fermer sans enregistrer'],
        defaultId: 0,
        cancelId: 0,
        title: 'AGOA WIKI',
        message: 'Vos dernières modifications n’ont pas pu être enregistrées.',
        detail: 'Restez pour copier votre texte ou réessayer.',
      });
      ok = r.response === 1;
    }
    if (!ok) return;
    closing = true;
    try {
      if (settings.folder) store.clearPresence(settings.folder, settings.client);
    } catch (err) {
      /* sans importance : la présence expire seule */
    }
    win.close();
  });
  win.on('closed', () => {
    win = null;
  });
  win.loadFile(path.join(__dirname, 'src', 'index.html'));
}

/* ---------- échanges avec la fenêtre ---------- */
const handle = (name, fn) =>
  ipcMain.handle(name, async (_e, ...args) => {
    try {
      return { ok: true, value: await fn(...args) };
    } catch (e) {
      return { ok: false, error: e && e.message ? e.message : String(e) };
    }
  });

handle('settings:get', describe);
handle('settings:setName', (name) => {
  const n = String(name || '').trim().slice(0, 80);
  if (!n) throw new Error('Indiquez votre prénom.');
  saveSettings({ name: n });
  return describe();
});
handle('settings:useFolder', (folder) => {
  /* seul le dossier proposé peut être utilisé sans passer par la boîte de dialogue */
  if (!folder || folder !== suggestFolder()) throw new Error('Choisissez le dossier avec le bouton « Parcourir ».');
  fs.mkdirSync(folder, { recursive: true });
  saveSettings({ folder });
  watchData();
  return describe();
});
handle('settings:chooseFolder', async () => {
  const r = await dialog.showOpenDialog(win, {
    title: 'Choisir le dossier du wiki',
    defaultPath: settings.folder || undefined,
    properties: ['openDirectory', 'createDirectory'],
  });
  if (r.canceled || !r.filePaths[0]) return null;
  saveSettings({ folder: r.filePaths[0] });
  watchData();
  return describe();
});
handle('settings:prefs', (p) => {
  const patch = {};
  if (Array.isArray(p.favorites)) patch.favorites = p.favorites.filter((x) => typeof x === 'string').slice(0, 200);
  if (typeof p.lastPage === 'string') patch.lastPage = p.lastPage;
  saveSettings(patch);
});
handle('data:load', () => Object.assign(store.loadAll(dir()), { presence: store.readPresence(dir(), settings.client) }));
handle('page:create', (p) => store.create(dir(), { title: p.title, parent: p.parent }, settings.name));
handle('page:save', (id, content, rev) => store.saveContent(dir(), id, content, rev, settings.name));
handle('page:move', (id, parent, index) => store.move(dir(), id, parent, index));
handle('page:trash', (id, trashed) => store.setTrashed(dir(), id, trashed));
handle('page:history', (id) =>
  store.history(dir(), id).slice(0, 100).flatMap((h) => {
    try {
      const v = store.readVersion(dir(), id, h.version);
      return [{ version: h.version, updatedAt: v.updatedAt, updatedBy: v.updatedBy, title: v.title }];
    } catch (e) {
      return [];
    }
  })
);
handle('page:version', (id, version) => store.readVersion(dir(), id, version));
handle('page:restore', (id, version) => store.restore(dir(), id, version, settings.name));
handle('image:add', (bytes, ext) => store.addImage(dir(), bytes, ext));
handle('image:choose', async () => {
  const r = await dialog.showOpenDialog(win, {
    title: 'Insérer une image',
    filters: [{ name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'gif', 'webp'] }],
    properties: ['openFile'],
  });
  if (r.canceled || !r.filePaths[0]) return null;
  return store.addImage(dir(), fs.readFileSync(r.filePaths[0]), path.extname(r.filePaths[0]).slice(1));
});
handle('presence:set', (id) => (id ? store.setPresence(dir(), id, settings.client, settings.name) : store.clearPresence(dir(), settings.client)));
handle('import:markdown', async () => {
  const r = await dialog.showOpenDialog(win, {
    title: 'Importer des pages (Markdown)',
    filters: [{ name: 'Markdown', extensions: ['md', 'markdown', 'txt'] }],
    properties: ['openFile', 'multiSelections'],
  });
  if (r.canceled || !r.filePaths.length) return [];
  return importFiles(dir(), r.filePaths, settings.name);
});
handle('app:openExternal', openExternal);
handle('app:showFolder', () => shell.openPath(dir()));
handle('app:checkUpdate', async () => {
  if (!updater) return 'Disponible uniquement dans la version installée.';
  if (updateReady) return 'Une nouvelle version est prête : elle s’installera à la fermeture.';
  try {
    const r = await updater.checkForUpdates();
    if (!r || !r.isUpdateAvailable) return 'À jour (version ' + app.getVersion() + ').';
    return 'Version ' + r.updateInfo.version + ' disponible : téléchargement en cours.';
  } catch (e) {
    return 'GitHub injoignable : vérifiez la connexion Internet.';
  }
});
ipcMain.on('app:flushed', (_e, ok) => {
  if (flushWaiter) flushWaiter(ok === true);
});

/* ---------- démarrage ---------- */
protocol.registerSchemesAsPrivileged([{ scheme: 'agoa-img', privileges: { standard: true, secure: true } }]);

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (!win) return;
    if (win.isMinimized()) win.restore();
    win.focus();
  });
  app.whenReady().then(() => {
    loadSettings();
    saveSettings({});
    protocol.handle('agoa-img', (req) => {
      const file = settings.folder && store.imagePath(settings.folder, new URL(req.url).pathname.slice(1));
      if (!file || !fs.existsSync(file)) return new Response('', { status: 404 });
      return net.fetch(pathToFileURL(file).toString());
    });
    Menu.setApplicationMenu(null);
    createWindow();
    watchData();
    initUpdater();
  });
  app.on('window-all-closed', () => app.quit());
}

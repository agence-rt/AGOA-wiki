'use strict';
const { contextBridge, ipcRenderer } = require('electron');

const call = (name) => async (...args) => {
  const r = await ipcRenderer.invoke(name, ...args);
  if (!r.ok) throw new Error(r.error);
  return r.value;
};

contextBridge.exposeInMainWorld('agoa', {
  settings: call('settings:get'),
  setName: call('settings:setName'),
  useFolder: call('settings:useFolder'),
  chooseFolder: call('settings:chooseFolder'),
  prefs: call('settings:prefs'),
  load: call('data:load'),
  create: call('page:create'),
  save: call('page:save'),
  move: call('page:move'),
  trash: call('page:trash'),
  history: call('page:history'),
  version: call('page:version'),
  restore: call('page:restore'),
  addImage: call('image:add'),
  chooseImage: call('image:choose'),
  presence: call('presence:set'),
  importMarkdown: call('import:markdown'),
  openExternal: call('app:openExternal'),
  showFolder: call('app:showFolder'),
  checkUpdate: call('app:checkUpdate'),
  onChanged: (fn) => ipcRenderer.on('data:changed', () => fn()),
  onFlush: (fn) =>
    ipcRenderer.on('app:flush', async () => {
      let ok = false;
      try {
        ok = await fn();
      } catch (e) {
        /* ok reste faux */
      }
      ipcRenderer.send('app:flushed', ok);
    }),
});

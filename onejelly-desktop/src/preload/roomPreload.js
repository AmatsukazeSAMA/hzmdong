'use strict';

const { contextBridge, ipcRenderer } = require('electron');

function subscribe(channel, handler) {
  if (typeof handler !== 'function') return () => {};
  const listener = (_event, payload) => handler(payload);
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
}

contextBridge.exposeInMainWorld('oneJellyRoom', Object.freeze({
  painted: () => ipcRenderer.send('room:painted'),
  onVisibility: (handler) => subscribe('room:visibility', handler),
  loadSave: () => ipcRenderer.invoke('save:load'),
  writeSave: (data) => ipcRenderer.invoke('save:write', data),
  recoverBackup: () => ipcRenderer.invoke('save:recover-backup'),
  resetCorruptSave: () => ipcRenderer.invoke('save:reset-corrupt'),
  openSaveFolder: () => ipcRenderer.invoke('save:open-folder'),

  openDesk: (payload) => ipcRenderer.invoke('desk:open', payload),
  toggleRhythm: () => ipcRenderer.send('rhythm:toggle'),
  presentDesk: (tripId) => ipcRenderer.send('desk:present', { tripId }),
  cancelDesk: (tripId) => ipcRenderer.send('desk:cancel', { tripId }),
  closeDesk: (tripId) => ipcRenderer.send('desk:close', { tripId }),
  syncDesk: (payload) => ipcRenderer.send('desk:sync', payload),
  confirmQuitSaved: () => ipcRenderer.send('app:quit-ready'),
  sendBridgeResponse: (payload) => ipcRenderer.send('bridge:response', payload),

  onDeskReady: (handler) => subscribe('desk:ready', handler),
  onDeskFailed: (handler) => subscribe('desk:failed', handler),
  onDeskReturned: (handler) => subscribe('desk:returned', handler),
  onRoomTick: (handler) => subscribe('room:tick', handler),
  onPrepareQuit: (handler) => subscribe('app:prepare-quit', handler),
  onBridgeRequest: (handler) => subscribe('bridge:request', handler)
}));

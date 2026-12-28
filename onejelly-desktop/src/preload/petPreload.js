'use strict';

const { contextBridge, ipcRenderer } = require('electron');

function subscribe(channel, handler) {
  if (typeof handler !== 'function') return () => {};
  const listener = (_event, payload) => handler(payload);
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
}

contextBridge.exposeInMainWorld('oneJellyPet', Object.freeze({
  notifyReady: (tripId) => ipcRenderer.send('pet:ready', { tripId }),
  setIgnoreMouse: (ignore) => ipcRenderer.send('pet:ignore-mouse', { ignore: Boolean(ignore) }),
  updateMask: (packed) => ipcRenderer.send('pet:mask', packed),
  dragStart: () => ipcRenderer.send('pet:drag-start'),
  dragMove: () => ipcRenderer.send('pet:drag-move'),
  dragEnd: () => ipcRenderer.send('pet:drag-end'),
  recall: () => ipcRenderer.send('pet:recall'),
  onState: (handler) => subscribe('pet:state', handler)
}));

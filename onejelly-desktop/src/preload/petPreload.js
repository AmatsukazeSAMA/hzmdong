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
  dragStart: point => ipcRenderer.send('pet:drag-start', point),
  dragMove: point => ipcRenderer.send('pet:drag-move', point),
  dragEnd: point => ipcRenderer.send('pet:drag-end', point),
  onAudioLevels: (handler) => subscribe('rhythm:levels', handler),
  onRhythmStatus: (handler) => subscribe('rhythm:status', handler),
  toggleRhythm: () => ipcRenderer.send('rhythm:toggle'),
  recall: () => ipcRenderer.send('pet:recall'),
  onState: (handler) => {
    const unsubscribe = subscribe('pet:state', handler);
    if (typeof handler === 'function') ipcRenderer.send('pet:subscribed');
    return unsubscribe;
  }
}));

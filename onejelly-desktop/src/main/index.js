'use strict';

const path = require('path');
const fs = require('fs');
const { app, BrowserWindow, ipcMain, screen, session, shell, Menu } = require('electron');
const { supportsAudioTap } = require('./mac');
const roomTray = require('./roomTray');
const { createAudioMonitor } = require('../audio/monitor');
const { createSaveStore } = require('./saveStore');
const { parseBridgeConfig, createBridgeServer } = require('./bridgeServer');
const {
  PET_WIN_W,
  PET_WIN_H,
  computeOpenBounds,
  computeDragBounds,
  alignPetBounds
} = require('./displayBounds');

const APP_ID = 'com.onejelly.desktop';
const APP_NAME = 'OneJelly';
const OPEN_TIMEOUT_MS = 6000;
const MAC_SUBSCRIBE_TIMEOUT_MS = 2500;
const QUIT_WAIT_MS = 2500;
const isMac = process.platform === 'darwin';
const systemAudioSupported = !app.commandLine.hasSwitch('disable-system-audio') &&
  (process.platform === 'win32' || (isMac && supportsAudioTap(process.getSystemVersion())));

const customUserData = app.commandLine.getSwitchValue('user-data-dir');
app.setName(APP_NAME);
if (customUserData) {
  app.setPath('userData', path.resolve(customUserData));
}
if (process.platform === 'win32') {
  app.setAppUserModelId(APP_ID);
}

const singleInstanceLock = app.requestSingleInstanceLock();
if (!singleInstanceLock) {
  app.quit();
  process.exit(0);
}

let roomWindow = null;
let roomPainted = false;
let firstPaintTimer = null;
let roomHidden = false;
let roomMinimized = false;
let petWindow = null;
let saveStore = null;
let bridgeServer = null;
let nextBridgeReqId = 1;
const pendingBridgeReqs = new Map();

const PET_MASK_W = 110;
const PET_MASK_H = 110;
const PET_MASK_BYTES = Math.ceil((PET_MASK_W * PET_MASK_H) / 8);

let activeTripId = 0;
let petSubscribed = false;
let petPainted = false;
let petReady = false;
let petIgnoringMouse = true;
let subscribeTimer = null;
let openTimer = null;
let paintTimer = null;
let dragAnchor = null;
let latestPetState = null;
let petHitMask = null;
let rhythmEligible = false;
let rhythmEnabled = true;
let rhythmFailed = false;
let silent = false;

// Only a confirmed D-key trip can listen. Never put audio into room state,
// saves or the optional bridge. The helper sends four band levels only.
const monitor = createAudioMonitor({
  executable: path.join(app.isPackaged ? process.resourcesPath : path.join(__dirname, '../../out'),
    'audio', isMac ? 'OneJellyAudio' : 'OneJellyAudio.exe'),
  onLevels(levels) {
    if (!rhythmEligible || !rhythmEnabled || !petReady || isQuitting) return;
    const quiet = levels.level < 0.0005;
    if (!quiet || !silent) sendToPet('rhythm:levels', levels);
    silent = quiet;
  },
  onStatus(status) {
    if (rhythmEligible && rhythmEnabled && petReady && !isQuitting) notifyRhythm(status);
  },
  onFailure() {
    // A stopped helper needs a new start (e.g. after permission was denied).
    // Temporary device changes send unavailable but keep the helper alive.
    rhythmFailed = true;
    updateTrayMenu();
  }
});

function notifyRhythm(status) {
  const state = { tripId: activeTripId, status };
  sendToPet('rhythm:status', state);
}

function applyRhythm() {
  silent = false;
  rhythmFailed = false;
  if (rhythmEnabled) {
    monitor.start();
  } else {
    monitor.stop();
    notifyRhythm('off');
  }
}

function toggleRhythm() {
  if (!rhythmEligible || !petReady || isQuitting) return;
  rhythmEnabled = rhythmFailed || !rhythmEnabled;
  applyRhythm();
  updateTrayMenu();
}

function endRhythm() {
  rhythmEligible = false;
  monitor.stop();
  updateTrayMenu();
}

let heartbeatTimer = null;
let cursorGuardTimer = null;
let isQuitting = false;
let quitReadyResolve = null;

const simulateOpenFailOnce = process.argv.includes('--simulate-pet-open-fail-once');
let simulatedOpenFailRemaining = simulateOpenFailOnce ? 1 : 0;

function iconPath(ext = 'png') {
  return path.join(__dirname, '..', '..', 'build', `icon.${ext}`);
}

function isFromRoom(event) {
  return Boolean(roomWindow && !roomWindow.isDestroyed() && event.sender === roomWindow.webContents);
}

function isFromPet(event) {
  return Boolean(petWindow && !petWindow.isDestroyed() && event.sender === petWindow.webContents);
}

function sanitizePetState(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const hue = Number.isInteger(raw.hue) && raw.hue >= 0 && raw.hue <= 15 ? raw.hue : 0;
  const dirt = Number.isFinite(raw.dirt) ? Math.min(1, Math.max(0, raw.dirt)) : 0;
  const sick = Boolean(raw.sick);
  const name = typeof raw.name === 'string' ? raw.name.slice(0, 16) : '';
  const gender = raw.gender === 0 || raw.gender === 1 ? raw.gender : null;
  const generation = Number.isInteger(raw.generation) && raw.generation >= 0 ? raw.generation : 0;
  let study = null;
  if (raw.study && typeof raw.study === 'object' && Number.isFinite(raw.study.start)) {
    study = {
      start: raw.study.start,
      rest: Boolean(raw.study.rest)
    };
  }
  return { hue, dirt, sick, name, gender, generation, study };
}

function clearOpenTimer() {
  clearTimeout(subscribeTimer);
  subscribeTimer = null;
  clearTimeout(openTimer);
  clearTimeout(paintTimer);
  openTimer = null;
  paintTimer = null;
}

function confirmPetPaint(win, tripId) {
  if (isQuitting || !win || win !== petWindow || win.isDestroyed() ||
      !tripId || tripId !== activeTripId || !petHitMask || petPainted) return;
  clearTimeout(paintTimer);
  paintTimer = null;
  petPainted = true;
  // The room still has to approve this exact trip before the panel can show.
  sendToRoom('desk:ready', { tripId });
}

function sendToRoom(channel, payload) {
  if (roomWindow && !roomWindow.isDestroyed() && !roomWindow.webContents.isDestroyed()) {
    roomWindow.webContents.send(channel, payload);
  }
}

function sendToPet(channel, payload) {
  if (petWindow && !petWindow.isDestroyed() && !petWindow.webContents.isDestroyed()) {
    petWindow.webContents.send(channel, payload);
  }
}

function destroyPetWindow() {
  endRhythm();
  clearOpenTimer();
  dragAnchor = null;
  petSubscribed = false;
  petPainted = false;
  petReady = false;
  petIgnoringMouse = true;
  petHitMask = null;
  if (!petWindow) return;
  const win = petWindow;
  petWindow = null;
  if (!win.isDestroyed()) {
    try {
      win.destroy();
    } catch {
      // Ignore already-destroyed errors.
    }
  }
}

function setRoomHidden(hidden) {
  if (roomHidden === hidden) return;
  roomHidden = hidden;
  sendToRoom('room:visibility', { hidden });
}

function updateTrayMenu() {
  roomTray.update({
    restore: restoreAndFocusRoom,
    quit: () => void gracefulQuit(),
    toggleRhythm,
    showRhythm: rhythmEligible && petReady,
    following: rhythmEnabled && !rhythmFailed
  });
}

function minimizeToTray() {
  if (!roomWindow || roomWindow.isDestroyed() || isQuitting) return;
  roomMinimized = true;
  setRoomHidden(true);
  if (!isMac && process.platform !== 'win32') return;
  try {
    roomTray.create(APP_NAME, iconPath('ico'), restoreAndFocusRoom);
    updateTrayMenu();
    // macOS keeps the native minimized window available from the Dock.
    if (!isMac) roomWindow.hide();
  } catch (error) {
    console.warn('Could not create the OneJelly tray menu:', error.message);
    roomTray.remove();
    // A missing shell icon should leave the normal taskbar minimize path intact.
  }
}

function roomRestored() {
  roomMinimized = false;
  setRoomHidden(isMac && app.isHidden());
  roomTray.remove();
}

function restoreAndFocusRoom() {
  if (isQuitting || !roomPainted || !roomWindow || roomWindow.isDestroyed()) return;
  if (isMac && app.isHidden()) app.show();
  if (roomWindow.isMinimized()) roomWindow.restore();
  if (isMac || !roomWindow.isVisible()) roomWindow.show();
  roomWindow.focus();
  roomRestored();
}

function lockDownWebContents(wc) {
  wc.setWindowOpenHandler(() => ({ action: 'deny' }));
  wc.on('will-navigate', (event) => {
    event.preventDefault();
  });
}

function setupOfflineRequestFilter() {
  session.defaultSession.webRequest.onBeforeRequest((details, callback) => {
    const url = details.url || '';
    const allowed =
      url.startsWith('file://') ||
      url.startsWith('data:') ||
      url.startsWith('blob:') ||
      url.startsWith('devtools://');
    callback({ cancel: !allowed });
  });
}

// A failed renderer cannot acknowledge a save. Flush any completed writes,
// then release the single-instance lock instead of leaving a hidden process.
function roomFailed() {
  if (!isQuitting) void gracefulQuit({ skipRenderer: true });
}

function createRoomWindow() {
  const winIcon = fs.existsSync(iconPath('png')) ? iconPath('png') : undefined;
  roomWindow = new BrowserWindow({
    width: 960,
    height: 720,
    minWidth: 520,
    minHeight: 420,
    title: '一颗小冻 · 2.12.7',
    backgroundColor: '#c3e9ea',
    acceptFirstMouse: isMac,
    autoHideMenuBar: true,
    show: false,
    icon: winIcon,
    webPreferences: {
      preload: path.join(__dirname, '..', 'preload', 'roomPreload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      allowRunningInsecureContent: false,
      backgroundThrottling: false
    }
  });

  if (isMac) {
    // Includes Cmd+H and macOS window occlusion. Keep the simulation ticking
    // without scheduling frames for a hidden or fully covered room.
    roomWindow.on('hide', () => setRoomHidden(true));
    roomWindow.on('show', () => {
      if (!roomWindow.isMinimized()) setRoomHidden(false);
    });
  } else {
    roomWindow.removeMenu();
  }
  lockDownWebContents(roomWindow.webContents);
  roomWindow.on('minimize', minimizeToTray);
  roomWindow.on('restore', roomRestored);

  roomWindow.on('close', (event) => {
    if (isQuitting) return;
    event.preventDefault();
    void gracefulQuit();
  });

  roomWindow.webContents.on('render-process-gone', roomFailed);
  roomWindow.webContents.on('preload-error', roomFailed);
  roomWindow.webContents.on('did-fail-load', (_e, _code, _message, _url, mainFrame) => {
    if (mainFrame) roomFailed();
  });

  roomWindow.on('closed', () => {
    roomTray.remove();
    destroyPetWindow();
    roomWindow = null;
  });

  firstPaintTimer = setTimeout(roomFailed, 30000);
  roomWindow.loadFile(path.join(__dirname, '..', 'renderer', 'room.html')).catch(roomFailed);
}

function screenPoint(value) {
  if (!Number.isFinite(value?.x) || !Number.isFinite(value?.y)) return null;
  return { x: Math.round(value.x), y: Math.round(value.y) };
}

function openPetWindow({ tripId, fromDrag, fromKey, anchor, state }) {
  const sanitized = sanitizePetState(state);
  if (!Number.isInteger(tripId) || tripId <= 0 || !sanitized) {
    return { ok: false, error: 'invalid-params' };
  }

  if (simulatedOpenFailRemaining > 0) {
    simulatedOpenFailRemaining -= 1;
    setTimeout(() => {
      sendToRoom('desk:failed', { tripId, reason: 'simulated-failure' });
    }, 30);
    return { ok: true };
  }

  // Cancel any existing pet window or in-flight open cleanly.
  destroyPetWindow();

  activeTripId = tripId;
  petReady = false;
  petIgnoringMouse = true;
  dragAnchor = null;
  latestPetState = sanitized;

  const displays = screen.getAllDisplays();
  const primaryDisplay = screen.getPrimaryDisplay();
  const release = fromDrag && screenPoint(anchor);
  const content = roomWindow?.getContentBounds();
  const anchorPoint = release && content
    ? { x: content.x + release.x, y: content.y + release.y }
    : fromDrag ? screen.getCursorScreenPoint() : null;
  const roomBounds =
    roomWindow && !roomWindow.isDestroyed() && !roomWindow.isMinimized()
      ? roomWindow.getBounds()
      : null;

  const initialBounds = alignPetBounds(computeOpenBounds({
    anchorPoint,
    roomBounds,
    displays,
    primaryDisplay,
    width: PET_WIN_W,
    height: PET_WIN_H
  }), displays, primaryDisplay);

  return createPetPanel({
    tripId, initialBounds,
    allowRhythm: systemAudioSupported && fromKey === true && !fromDrag
  });
}

// Preserve the gesture, location and hard deadline across at most one Mac
// renderer replacement. The snapshot stays live in latestPetState.
function createPetPanel(trip, existingDeadline = null) {
  const { tripId, initialBounds, allowRhythm } = trip;
  let created;
  try {
    created = new BrowserWindow({
      x: initialBounds.x,
      y: initialBounds.y,
      width: PET_WIN_W,
      height: PET_WIN_H,
      frame: false,
      // A macOS panel joins Spaces and floats over fullscreen apps without
      // hiding the Dock or activating the room on the first drag.
      ...(isMac ? { type: 'panel', acceptFirstMouse: true } : {}),
      thickFrame: false,
      roundedCorners: false,
      transparent: true,
      hasShadow: false,
      alwaysOnTop: true,
      resizable: false,
      maximizable: false,
      minimizable: false,
      fullscreenable: false,
      skipTaskbar: true,
      show: false,
      backgroundColor: '#00000000',
      title: '一颗小冻',
      webPreferences: {
        preload: path.join(__dirname, '..', 'preload', 'petPreload.js'),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        webSecurity: true,
        allowRunningInsecureContent: false,
        backgroundThrottling: false
      }
    });
  } catch (err) {
    activeTripId = 0;
    sendToRoom('desk:failed', { tripId, reason: err.message || 'create-window-failed' });
    return { ok: false, error: err.message || 'create-window-failed' };
  }

  petWindow = created;
  rhythmEligible = allowRhythm;
  if (!isMac) created.removeMenu();
  created.setAlwaysOnTop(true, 'floating');
  lockDownWebContents(created.webContents);

  const handleFailure = (reason) => {
    if (petWindow !== created || activeTripId !== tripId) return;
    const wasReady = petPainted;
    activeTripId = 0;
    destroyPetWindow();
    if (wasReady) {
      sendToRoom('desk:returned', { tripId, revealRoom: false, reason });
    } else {
      sendToRoom('desk:failed', { tripId, reason });
    }
  };

  const deadline = existingDeadline ?? performance.now() + OPEN_TIMEOUT_MS;
  const remaining = deadline - performance.now();
  if (remaining <= 0) {
    handleFailure('timeout-subscribe');
    return { ok: false, error: 'timeout-subscribe' };
  }
  openTimer = setTimeout(() => {
    const phase = petPainted ? 'present' : petHitMask ? 'ready' : petSubscribed ? 'paint' : 'subscribe';
    handleFailure('timeout-' + phase);
  }, remaining);

  if (isMac && existingDeadline === null) {
    // A hidden panel can stall before its preload subscribes. It has not
    // painted, been shown, or started an audio session at this point.
    subscribeTimer = setTimeout(() => {
      if (isQuitting || petWindow !== created || activeTripId !== tripId ||
          created.isDestroyed() || petSubscribed) return;
      if (performance.now() >= deadline) return handleFailure('timeout-subscribe');
      destroyPetWindow();
      if (!isQuitting && activeTripId === tripId) createPetPanel(trip, deadline);
    }, MAC_SUBSCRIBE_TIMEOUT_MS);
  }

  created.webContents.on('preload-error', () => handleFailure('preload-error'));
  created.webContents.on('did-fail-load', (_ev, errorCode, errorDescription) => {
    handleFailure(`load-failed:${errorCode}:${errorDescription}`);
  });

  created.webContents.on('render-process-gone', (_ev, details) => {
    handleFailure(`render-gone:${details?.reason || 'unknown'}`);
  });

  created.on('closed', () => {
    // A retired panel may close after its replacement took the same trip ID.
    if (petWindow !== created || activeTripId !== tripId) return;
    petWindow = null;
    activeTripId = 0;
    destroyPetWindow();
    if (!isQuitting) sendToRoom('desk:returned', { tripId, revealRoom: false, reason: 'closed' });
  });

  created.loadFile(path.join(__dirname, '..', 'renderer', 'pet.html')).catch((err) => {
    handleFailure(err?.message || 'load-file-failed');
  });

  return { ok: true };
}

function isCursorOverPetSilhouette(cur, bounds) {
  const relX = cur.x - bounds.x;
  const relY = cur.y - bounds.y;
  if (relX < 0 || relX >= bounds.width || relY < 0 || relY >= bounds.height) {
    return false;
  }
  if (!petHitMask || petHitMask.length !== PET_MASK_BYTES) {
    return false;
  }
  const lx = Math.floor((relX / bounds.width) * PET_MASK_W);
  const ly = Math.floor((relY / bounds.height) * PET_MASK_H);
  if (lx < 0 || lx >= PET_MASK_W || ly < 0 || ly >= PET_MASK_H) return false;
  const idx = lx + ly * PET_MASK_W;
  return (petHitMask[idx >> 3] & (1 << (idx & 7))) !== 0;
}

function applyPetMouseIgnore(ignore) {
  if (!petWindow || petWindow.isDestroyed() || !petReady) return;
  if (ignore && dragAnchor) return;
  if (ignore === petIgnoringMouse) return;
  petIgnoringMouse = ignore;
  try {
    petWindow.setIgnoreMouseEvents(ignore, ignore ? { forward: true } : undefined);
  } catch {
    // Ignore transient window errors.
  }
}

function startBackgroundTimers() {
  if (!heartbeatTimer) {
    heartbeatTimer = setInterval(() => {
      if (isQuitting || !roomWindow || roomWindow.isDestroyed()) return;
      // AppKit can change isMinimized() without delivering the matching
      // minimize/restore event. Reconcile on the existing one-second tick.
      if (isMac && roomWindow.isMinimized() !== roomMinimized) {
        if (roomMinimized) roomRestored();
        else minimizeToTray();
      }
      if (petWindow || roomHidden) {
        sendToRoom('room:tick', { now: Date.now(), petActive: Boolean(petWindow && petReady) });
      }
    }, 1000);
  }

  if (!cursorGuardTimer) {
    cursorGuardTimer = setInterval(() => {
      if (!petWindow || petWindow.isDestroyed() || !petReady || dragAnchor) return;
      const cur = screen.getCursorScreenPoint();
      const b = petWindow.getBounds();
      const onJelly = isCursorOverPetSilhouette(cur, b);
      applyPetMouseIgnore(!onJelly);
    }, 30);
  }
}

function stopBackgroundTimers() {
  if (heartbeatTimer) {
    clearInterval(heartbeatTimer);
    heartbeatTimer = null;
  }
  if (cursorGuardTimer) {
    clearInterval(cursorGuardTimer);
    cursorGuardTimer = null;
  }
}

function keepWindowsOnActiveDisplays() {
  const displays = screen.getAllDisplays();
  const primaryDisplay = screen.getPrimaryDisplay();

  if (petWindow && !petWindow.isDestroyed()) {
    const current = petWindow.getBounds();
    const safe = alignPetBounds(current, displays, primaryDisplay);
    petWindow.setBounds(safe, false);
  }

  if (roomWindow && !roomWindow.isDestroyed() && !roomWindow.isMinimized()) {
    const rb = roomWindow.getBounds();
    const center = { x: rb.x + rb.width / 2, y: rb.y + rb.height / 2 };
    const visibleOnAny = displays.some((d) => {
      const wa = d.workArea || d.bounds;
      return (
        center.x >= wa.x &&
        center.x <= wa.x + wa.width &&
        center.y >= wa.y &&
        center.y <= wa.y + wa.height
      );
    });
    if (!visibleOnAny && primaryDisplay) {
      const wa = primaryDisplay.workArea || primaryDisplay.bounds;
      roomWindow.setBounds({
        x: Math.round(wa.x + Math.max(0, (wa.width - rb.width) / 2)),
        y: Math.round(wa.y + Math.max(0, (wa.height - rb.height) / 2)),
        width: Math.min(rb.width, wa.width),
        height: Math.min(rb.height, wa.height)
      });
    }
  }
}

function dispatchBridgeToRoom(request) {
  if (isQuitting) return Promise.resolve({ ok: false, error: 'app-quitting' });
  return new Promise((resolve, reject) => {
    if (!roomWindow || roomWindow.isDestroyed() || roomWindow.webContents.isDestroyed()) {
      resolve({ ok: false, error: 'room-unavailable' });
      return;
    }
    const id = nextBridgeReqId++;
    const timer = setTimeout(() => {
      pendingBridgeReqs.delete(id);
      resolve({ ok: false, error: 'room-timeout' });
    }, 5000);
    pendingBridgeReqs.set(id, {
      resolve: (val) => {
        clearTimeout(timer);
        resolve(val);
      },
      reject: (err) => {
        clearTimeout(timer);
        reject(err);
      }
    });
    sendToRoom('bridge:request', { id, ...request });
  });
}

async function gracefulQuit({ skipRenderer = false } = {}) {
  if (isQuitting) return;
  isQuitting = true;
  clearTimeout(firstPaintTimer);
  roomTray.remove();
  stopBackgroundTimers();
  activeTripId = 0;
  destroyPetWindow();
  for (const { resolve } of pendingBridgeReqs.values()) {
    resolve({ ok: false, error: 'app-quitting' });
  }
  pendingBridgeReqs.clear();
  const stoppingBridge = bridgeServer?.stop().catch(() => {});
  bridgeServer = null;

  if (!skipRenderer && roomWindow && !roomWindow.isDestroyed() && !roomWindow.webContents.isDestroyed()) {
    await new Promise((resolve) => {
      quitReadyResolve = resolve;
      const timer = setTimeout(() => {
        if (quitReadyResolve) {
          const fn = quitReadyResolve;
          quitReadyResolve = null;
          fn();
        }
      }, QUIT_WAIT_MS);
      const origResolve = quitReadyResolve;
      quitReadyResolve = () => {
        clearTimeout(timer);
        quitReadyResolve = null;
        origResolve();
      };
      sendToRoom('app:prepare-quit', {});
    });
  }

  await Promise.all([stoppingBridge, saveStore?.flush()]);

  if (roomWindow && !roomWindow.isDestroyed()) {
    roomWindow.destroy();
    roomWindow = null;
  }
  app.quit();
}

function registerIpc() {
  // ready-to-show can precede the asynchronous load of the room or recovery screen.
  ipcMain.on('room:painted', (event) => {
    if (isQuitting || !isFromRoom(event) || roomPainted) return;
    clearTimeout(firstPaintTimer);
    roomPainted = true;
    roomWindow.show();
  });

  // Room save channels
  ipcMain.handle('save:load', async (event) => {
    if (!isFromRoom(event)) throw new Error('Unauthorized sender');
    return saveStore.load();
  });

  ipcMain.handle('save:write', async (event, data) => {
    if (!isFromRoom(event)) throw new Error('Unauthorized sender');
    return saveStore.write(data);
  });

  ipcMain.handle('save:recover-backup', async (event) => {
    if (!isFromRoom(event)) throw new Error('Unauthorized sender');
    return saveStore.recoverFromBackup();
  });

  ipcMain.handle('save:reset-corrupt', async (event) => {
    if (!isFromRoom(event)) throw new Error('Unauthorized sender');
    return saveStore.resetCorruptSave();
  });

  ipcMain.handle('save:open-folder', async (event) => {
    if (!isFromRoom(event)) throw new Error('Unauthorized sender');
    await fs.promises.mkdir(saveStore.saveDir, { recursive: true });
    const err = await shell.openPath(saveStore.saveDir);
    return { ok: !err, error: err || '' };
  });

  // Desk handoff channels (room -> main)
  ipcMain.handle('desk:open', (event, payload) => {
    if (!isFromRoom(event)) throw new Error('Unauthorized sender');
    if (isQuitting) return { ok: false, error: 'app-quitting' };
    if (!payload || typeof payload !== 'object') return { ok: false, error: 'invalid-payload' };
    return openPetWindow({
      tripId: payload.tripId,
      fromDrag: Boolean(payload.fromDrag),
      fromKey: payload.fromKey === true,
      anchor: payload.anchor,
      state: payload.state
    });
  });

  ipcMain.on('desk:cancel', (event, payload) => {
    if (!isFromRoom(event)) return;
    const tripId = payload?.tripId;
    if (!tripId || tripId === activeTripId) {
      activeTripId = 0;
      destroyPetWindow();
    }
  });

  ipcMain.on('desk:close', (event, payload) => {
    if (!isFromRoom(event)) return;
    const tripId = payload?.tripId;
    if (!tripId || tripId === activeTripId) {
      activeTripId = 0;
      destroyPetWindow();
    }
  });

  ipcMain.on('desk:sync', (event, payload) => {
    if (!isFromRoom(event)) return;
    const sanitized = sanitizePetState(payload?.state);
    if (!sanitized) return;
    latestPetState = sanitized;
    if (petWindow && !petWindow.isDestroyed() && activeTripId > 0) {
      sendToPet('pet:state', { tripId: activeTripId, state: latestPetState });
    }
  });

  ipcMain.on('app:quit-ready', (event) => {
    if (!isFromRoom(event)) return;
    if (quitReadyResolve) {
      quitReadyResolve();
    }
  });

  ipcMain.on('bridge:response', (event, payload) => {
    if (!isFromRoom(event)) return;
    const id = payload?.id;
    const entry = pendingBridgeReqs.get(id);
    if (!entry) return;
    pendingBridgeReqs.delete(id);
    entry.resolve(payload.result);
  });

  // Pet channels (pet -> main)
  // Only the current panel, after subscribing to pet:state, can request its
  // initial snapshot. Late messages from a cancelled panel have no effect.
  ipcMain.on('pet:subscribed', (event) => {
    if (!isFromPet(event) || isQuitting || petSubscribed || !activeTripId) return;
    clearTimeout(subscribeTimer);
    subscribeTimer = null;
    petSubscribed = true;
    sendToPet('pet:state', { tripId: activeTripId, state: latestPetState });
  });

  ipcMain.on('pet:ready', (event, payload) => {
    if (isFromPet(event)) confirmPetPaint(petWindow, payload?.tripId);
  });

  ipcMain.on('desk:present', (event, payload) => {
    if (isQuitting || !isFromRoom(event) || !petPainted || petReady || !activeTripId ||
        payload?.tripId !== activeTripId || !petWindow || petWindow.isDestroyed()) return;
    clearOpenTimer();
    petReady = true;
    const bounds = petWindow.getBounds();
    const safe = alignPetBounds(bounds, screen.getAllDisplays(), screen.getPrimaryDisplay());
    petWindow.setBounds(safe, false);
    petIgnoringMouse = !isCursorOverPetSilhouette(screen.getCursorScreenPoint(), safe);
    petWindow.setIgnoreMouseEvents(petIgnoringMouse, petIgnoringMouse ? { forward: true } : undefined);
    petWindow.showInactive();
    if (rhythmEligible) {
      applyRhythm();
      updateTrayMenu();
    }
  });

  ipcMain.on('rhythm:toggle', event => {
    if (isFromRoom(event) || isFromPet(event)) toggleRhythm();
  });

  ipcMain.on('pet:mask', (event, packed) => {
    if (!isFromPet(event) || !petSubscribed) return;
    if (!(packed instanceof Uint8Array || Buffer.isBuffer(packed)) || packed.byteLength !== PET_MASK_BYTES) return;
    const first = !petHitMask;
    petHitMask = new Uint8Array(packed);
    // The mask is published after putImageData. If AppKit suspends both
    // animation frames and timers on the hidden page, the main process
    // can finish the handoff. A cancelled or replaced panel never qualifies.
    if (first) paintTimer = setTimeout(confirmPetPaint, 200, petWindow, activeTripId);
  });

  ipcMain.on('pet:ignore-mouse', (event, payload) => {
    if (!isFromPet(event) || !petReady) return;
    applyPetMouseIgnore(Boolean(payload?.ignore));
  });

  ipcMain.on('pet:drag-start', (event, point) => {
    if (!isFromPet(event) || !petReady || dragAnchor) return;
    // Protect pointer capture as soon as the button goes down, even at a moving edge.
    applyPetMouseIgnore(false);
    dragAnchor = {
      cursor: screenPoint(point) || screen.getCursorScreenPoint(),
      bounds: petWindow.getBounds(),
      moved: false
    };
  });

  function movePet(point, release) {
    const cursor = screenPoint(point);
    const current = petWindow.getBounds();
    let next = current;
    if (cursor) {
      dragAnchor.moved = true;
      next = computeDragBounds({
        anchorCursor: dragAnchor.cursor,
        anchorBounds: dragAnchor.bounds,
        currentCursor: cursor
      });
    }
    if (!dragAnchor.moved) return;
    const safe = alignPetBounds(next, screen.getAllDisplays(), screen.getPrimaryDisplay(), release);
    if (current.x !== safe.x || current.y !== safe.y || current.width !== safe.width || current.height !== safe.height) {
      petWindow.setBounds(safe, false);
    }
  }

  ipcMain.on('pet:drag-move', (event, point) => {
    if (isFromPet(event) && petReady && dragAnchor) movePet(point, false);
  });

  ipcMain.on('pet:drag-end', (event, point) => {
    if (!isFromPet(event) || !dragAnchor) return;
    try {
      movePet(point, true);
    } finally {
      dragAnchor = null;
    }
  });

  ipcMain.on('pet:recall', (event) => {
    if (!isFromPet(event)) return;
    const tripId = activeTripId;
    activeTripId = 0;
    destroyPetWindow();
    restoreAndFocusRoom();
    sendToRoom('desk:returned', { tripId, revealRoom: true, reason: 'recall' });
  });
}

app.on('second-instance', () => {
  restoreAndFocusRoom();
});

app.whenReady().then(() => {
  if (isMac) {
    Menu.setApplicationMenu(Menu.buildFromTemplate([
      { role: 'appMenu' }, { role: 'fileMenu' }, { role: 'editMenu' }, { role: 'windowMenu' }
    ]));
    app.on('activate', restoreAndFocusRoom);
  }
  saveStore = createSaveStore(path.join(app.getPath('userData'), 'save'));
  setupOfflineRequestFilter();
  registerIpc();
  createRoomWindow();
  startBackgroundTimers();

  screen.on('display-removed', keepWindowsOnActiveDisplays);
  screen.on('display-metrics-changed', keepWindowsOnActiveDisplays);

  const bridgeCfg = parseBridgeConfig(process.argv, process.env);
  if (bridgeCfg.enabled) {
    bridgeServer = createBridgeServer({
      port: bridgeCfg.port,
      token: bridgeCfg.token,
      discoveryPath: path.join(app.getPath('userData'), 'bridge.json'),
      appVersion: app.getVersion(),
      dispatchToRoom: dispatchBridgeToRoom
    });
    bridgeServer.start().catch(() => {
      // Non-fatal: game remains fully playable even if bridge port is busy.
      bridgeServer = null;
    });
  }
});

app.on('before-quit', (event) => {
  if (!isQuitting) {
    event.preventDefault();
    void gracefulQuit();
  }
});

app.on('window-all-closed', () => {
  if (!isQuitting) {
    app.quit();
  }
});

'use strict';

const path = require('path');
const fs = require('fs');
const { app, BrowserWindow, ipcMain, screen, session, shell } = require('electron');
const { createSaveStore } = require('./saveStore');
const { parseBridgeConfig, createBridgeServer } = require('./bridgeServer');
const {
  PET_WIN_W,
  PET_WIN_H,
  computeOpenBounds,
  computeDragBounds,
  clampDragEndBounds,
  ensureWindowOnDisplays
} = require('./displayBounds');

const APP_ID = 'com.onejelly.desktop';
const APP_NAME = 'OneJelly';
const OPEN_TIMEOUT_MS = 6000;
const QUIT_WAIT_MS = 2500;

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
let petWindow = null;
let saveStore = null;
let bridgeServer = null;
let nextBridgeReqId = 1;
const pendingBridgeReqs = new Map();

const PET_MASK_W = 110;
const PET_MASK_H = 110;
const PET_MASK_BYTES = Math.ceil((PET_MASK_W * PET_MASK_H) / 8);

let activeTripId = 0;
let petReady = false;
let petIgnoringMouse = true;
let intentionalPetClose = false;
let openTimer = null;
let dragAnchor = null;
let latestPetState = null;
let petHitMask = null;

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
  if (openTimer) {
    clearTimeout(openTimer);
    openTimer = null;
  }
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

function destroyPetWindow(intentional = true) {
  clearOpenTimer();
  dragAnchor = null;
  petReady = false;
  petIgnoringMouse = true;
  petHitMask = null;
  if (!petWindow) return;
  const win = petWindow;
  petWindow = null;
  intentionalPetClose = intentional;
  if (!win.isDestroyed()) {
    try {
      win.destroy();
    } catch {
      // Ignore already-destroyed errors.
    }
  }
  intentionalPetClose = false;
}

function restoreAndFocusRoom() {
  if (!roomWindow || roomWindow.isDestroyed()) return;
  if (roomWindow.isMinimized()) roomWindow.restore();
  if (!roomWindow.isVisible()) roomWindow.show();
  roomWindow.focus();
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

function createRoomWindow() {
  const winIcon = fs.existsSync(iconPath('png')) ? iconPath('png') : undefined;
  roomWindow = new BrowserWindow({
    width: 960,
    height: 720,
    minWidth: 520,
    minHeight: 420,
    title: '一颗小冻 · 2.12.6',
    backgroundColor: '#c3e9ea',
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

  roomWindow.setMenuBarVisibility(false);
  lockDownWebContents(roomWindow.webContents);

  roomWindow.once('ready-to-show', () => {
    if (roomWindow && !roomWindow.isDestroyed()) {
      roomWindow.show();
    }
  });

  roomWindow.on('close', (event) => {
    if (isQuitting) return;
    event.preventDefault();
    void gracefulQuit();
  });

  roomWindow.on('closed', () => {
    destroyPetWindow(true);
    roomWindow = null;
  });

  roomWindow.loadFile(path.join(__dirname, '..', 'renderer', 'room.html'));
}

function openPetWindow({ tripId, fromDrag, state }) {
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
  destroyPetWindow(true);

  activeTripId = tripId;
  petReady = false;
  petIgnoringMouse = true;
  dragAnchor = null;
  latestPetState = sanitized;

  const displays = screen.getAllDisplays();
  const primaryDisplay = screen.getPrimaryDisplay();
  const anchorPoint = fromDrag ? screen.getCursorScreenPoint() : null;
  const roomBounds =
    roomWindow && !roomWindow.isDestroyed() && !roomWindow.isMinimized()
      ? roomWindow.getBounds()
      : null;

  const initialBounds = computeOpenBounds({
    anchorPoint,
    roomBounds,
    displays,
    primaryDisplay,
    width: PET_WIN_W,
    height: PET_WIN_H
  });

  let created;
  try {
    created = new BrowserWindow({
      x: initialBounds.x,
      y: initialBounds.y,
      width: PET_WIN_W,
      height: PET_WIN_H,
      frame: false,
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
  created.removeMenu();
  created.setAlwaysOnTop(true, 'floating');
  lockDownWebContents(created.webContents);

  const handleFailure = (reason) => {
    if (petWindow !== created || activeTripId !== tripId) return;
    const wasReady = petReady;
    activeTripId = 0;
    destroyPetWindow(true);
    if (wasReady) {
      sendToRoom('desk:returned', { tripId, revealRoom: false, reason });
    } else {
      sendToRoom('desk:failed', { tripId, reason });
    }
  };

  openTimer = setTimeout(() => {
    handleFailure('timeout');
  }, OPEN_TIMEOUT_MS);

  created.webContents.on('did-fail-load', (_ev, errorCode, errorDescription) => {
    handleFailure(`load-failed:${errorCode}:${errorDescription}`);
  });

  created.webContents.on('render-process-gone', (_ev, details) => {
    handleFailure(`render-gone:${details?.reason || 'unknown'}`);
  });

  created.webContents.once('did-finish-load', () => {
    if (petWindow !== created || activeTripId !== tripId || created.isDestroyed()) return;
    sendToPet('pet:state', { tripId, state: latestPetState });
  });

  created.on('closed', () => {
    const wasIntentional = intentionalPetClose;
    const closedTripId = activeTripId;
    if (petWindow === created) {
      clearOpenTimer();
      petWindow = null;
      dragAnchor = null;
      petReady = false;
      petIgnoringMouse = true;
      activeTripId = 0;
    }
    if (!wasIntentional && closedTripId === tripId && !isQuitting) {
      sendToRoom('desk:returned', { tripId, revealRoom: false, reason: 'closed' });
    }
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
      const roomHidden = roomWindow.isMinimized() || !roomWindow.isVisible();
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
    const safe = ensureWindowOnDisplays(
      { x: current.x, y: current.y, width: PET_WIN_W, height: PET_WIN_H },
      displays,
      primaryDisplay
    );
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

async function gracefulQuit() {
  if (isQuitting) return;
  isQuitting = true;
  stopBackgroundTimers();
  for (const { resolve } of pendingBridgeReqs.values()) {
    resolve({ ok: false, error: 'app-quitting' });
  }
  pendingBridgeReqs.clear();
  if (bridgeServer) {
    try {
      await bridgeServer.stop();
    } catch {
      // Ignore bridge shutdown errors.
    }
    bridgeServer = null;
  }
  activeTripId = 0;
  destroyPetWindow(true);

  if (roomWindow && !roomWindow.isDestroyed() && !roomWindow.webContents.isDestroyed()) {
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

  if (saveStore) {
    await saveStore.flush();
  }

  if (roomWindow && !roomWindow.isDestroyed()) {
    roomWindow.destroy();
    roomWindow = null;
  }
  app.quit();
}

function registerIpc() {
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
    if (!payload || typeof payload !== 'object') return { ok: false, error: 'invalid-payload' };
    return openPetWindow({
      tripId: payload.tripId,
      fromDrag: Boolean(payload.fromDrag),
      state: payload.state
    });
  });

  ipcMain.on('desk:cancel', (event, payload) => {
    if (!isFromRoom(event)) return;
    const tripId = payload?.tripId;
    if (!tripId || tripId === activeTripId) {
      activeTripId = 0;
      destroyPetWindow(true);
    }
  });

  ipcMain.on('desk:close', (event, payload) => {
    if (!isFromRoom(event)) return;
    const tripId = payload?.tripId;
    if (!tripId || tripId === activeTripId) {
      activeTripId = 0;
      destroyPetWindow(true);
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
  ipcMain.on('pet:ready', (event, payload) => {
    if (!isFromPet(event)) return;
    const tripId = payload?.tripId;
    if (!Number.isInteger(tripId) || tripId !== activeTripId || petReady) {
      return;
    }
    clearOpenTimer();
    petReady = true;

    const displays = screen.getAllDisplays();
    const primaryDisplay = screen.getPrimaryDisplay();
    const safeBounds = ensureWindowOnDisplays(
      { ...petWindow.getBounds(), width: PET_WIN_W, height: PET_WIN_H },
      displays,
      primaryDisplay
    );
    petWindow.setBounds(safeBounds, false);
    petWindow.showInactive();
    petWindow.setAlwaysOnTop(true, 'floating');
    petIgnoringMouse = true;
    petWindow.setIgnoreMouseEvents(true, { forward: true });
    setImmediate(() => {
      if (petWindow && !petWindow.isDestroyed() && petReady && petIgnoringMouse && !dragAnchor) {
        try {
          petWindow.setIgnoreMouseEvents(true, { forward: true });
        } catch {
          // Ignore transient errors.
        }
      }
    });

    sendToRoom('desk:ready', { tripId });
  });

  ipcMain.on('pet:mask', (event, packed) => {
    if (!isFromPet(event)) return;
    if (packed instanceof Uint8Array && packed.byteLength === PET_MASK_BYTES) {
      petHitMask = new Uint8Array(packed);
    } else if (Buffer.isBuffer(packed) && packed.byteLength === PET_MASK_BYTES) {
      petHitMask = new Uint8Array(packed);
    }
  });

  ipcMain.on('pet:ignore-mouse', (event, payload) => {
    if (!isFromPet(event) || !petReady) return;
    applyPetMouseIgnore(Boolean(payload?.ignore));
  });

  ipcMain.on('pet:drag-start', (event) => {
    if (!isFromPet(event) || !petReady) return;
    petIgnoringMouse = false;
    try {
      petWindow.setIgnoreMouseEvents(false);
    } catch {
      // Ignore.
    }
    dragAnchor = {
      cursor: screen.getCursorScreenPoint(),
      bounds: petWindow.getBounds()
    };
  });

  ipcMain.on('pet:drag-move', (event) => {
    if (!isFromPet(event) || !petReady || !dragAnchor) return;
    const next = computeDragBounds({
      anchorCursor: dragAnchor.cursor,
      anchorBounds: dragAnchor.bounds,
      currentCursor: screen.getCursorScreenPoint(),
      width: PET_WIN_W,
      height: PET_WIN_H
    });
    petWindow.setBounds(next, false);
  });

  ipcMain.on('pet:drag-end', (event) => {
    if (!isFromPet(event)) return;
    if (!dragAnchor) return;
    dragAnchor = null;
    if (!petWindow || petWindow.isDestroyed()) return;
    const clamped = clampDragEndBounds(
      { ...petWindow.getBounds(), width: PET_WIN_W, height: PET_WIN_H },
      screen.getAllDisplays(),
      screen.getPrimaryDisplay()
    );
    petWindow.setBounds(clamped, false);
  });

  ipcMain.on('pet:recall', (event) => {
    if (!isFromPet(event)) return;
    const tripId = activeTripId;
    activeTripId = 0;
    destroyPetWindow(true);
    restoreAndFocusRoom();
    sendToRoom('desk:returned', { tripId, revealRoom: true, reason: 'recall' });
  });
}

app.on('second-instance', () => {
  restoreAndFocusRoom();
});

app.whenReady().then(() => {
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

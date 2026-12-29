'use strict';

// Integration test with the real main process, windows, preload IPC and system menu.
// Delay disk access and inject level data so this test needs no live audio source.
const { app, ipcMain, Menu, screen } = require('electron');
const roomTray = require('../src/main/roomTray');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const saves = require('../src/main/saveStore');
const audio = require('../src/audio/monitor');
const { createMenuBarIcon, supportsAudioTap } = require('../src/main/mac');

const isMac = process.platform === 'darwin';
if (!isMac && process.platform !== 'win32') {
  console.log('Desktop tray tests require Windows or macOS.');
  process.exit(0);
}

let reachedTrayQuit = false;
app.once('before-quit', () => {
  if (!reachedTrayQuit) {
    console.error('Desktop test exited before reaching the tray quit check');
    app.exit(1);
  }
});

const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'jelly-desktop-'));
app.setPath('userData', profile);
const hasAudio = !app.commandLine.hasSwitch('disable-system-audio') &&
  (!isMac || supportsAudioTap(process.getSystemVersion()));
app.commandLine.appendSwitch('mute-audio');
delete process.env.ONEJELLY_MCP_BRIDGE;
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const makeStore = saves.createSaveStore;
let loaded = false;
saves.createSaveStore = dir => {
  const store = makeStore(dir);
  const load = store.load;
  store.load = async () => {
    await sleep(400);
    const result = await load();
    loaded = true;
    return result;
  };
  return store;
};

let starts = 0, listening = false, callbacks;
audio.createAudioMonitor = options => {
  callbacks = options;
  return {
    start() {
      starts++;
      listening = true;
      callbacks.onStatus('listening');
    },
    stop() { listening = false; }
  };
};
let minimizedIcon;
let room, pet, earlyShow = false, petShows = 0;
const shown = new WeakSet();
const events = [];
// On macOS, show/hide reflect AppKit occlusion changes. Wait for a presented
// frame before minimizing instead of racing the initial window animation.
function visible(win) {
  if (!win || win.isDestroyed() || win.isMinimized()) return false;
  return isMac ? shown.has(win) : win.isVisible();
}
const js = code => room.webContents.executeJavaScript(code);
const petJs = code => pet.webContents.executeJavaScript(code);
async function until(predicate, message, timeout = 8000) {
  // A Dock transition can keep AppKit inside its native animation loop.
  // Check the actual state after a delayed wake before declaring a timeout.
  const start = performance.now();
  let attempts = 0;
  for (;;) {
    attempts++;
    const ready = await predicate();
    const elapsed = Math.round(performance.now() - start);
    if (ready) {
      if (elapsed >= 1000) console.log('WAIT', message, elapsed, 'ms, checks:', attempts);
      return;
    }
    if (elapsed >= timeout) break;
    await sleep(20);
  }
  console.error('Desktop state', {
    attempts, elapsed: Math.round(performance.now() - start),
    roomVisible: visible(room), minimized: room?.isMinimized(), focused: room?.isFocused(),
    menu: !!roomTray.menu, tray: !!roomTray.icon && !roomTray.icon.isDestroyed(),
    petVisible: visible(pet), roomPaused: await js('appAway'),
    events: events.slice(-20)
  });
  throw new Error('Timed out: ' + message);
}

async function key(win, letter, modifiers = 0) {
  const debug = win.webContents.debugger;
  if (!debug.isAttached()) debug.attach('1.3');
  for (const type of ['keyDown', 'keyUp']) {
    if (!win.isDestroyed()) await debug.sendCommand('Input.dispatchKeyEvent', {
      type, key: letter, code: 'Key' + letter.toUpperCase(), modifiers
    });
  }
}

const transitionTimeout = isMac ? 30000 : 8000;

async function minimize() {
  const start = performance.now();
  room.minimize();
  await until(() => isMac ? room.isMinimized() : !room.isVisible(), 'native minimization', transitionTimeout);
  await until(() => roomTray.icon && !roomTray.icon.isDestroyed() && roomTray.menu, 'minimize to tray', transitionTimeout);
  minimizedIcon = roomTray.icon;
  await until(() => js('appAway&&!frameRequest'), 'pause room', transitionTimeout);
  if (isMac) console.log('Mac minimize + menu', Math.round(performance.now() - start), 'ms');
}

async function restored() {
  await until(() => visible(room) && minimizedIcon.isDestroyed(), 'restore room', transitionTimeout);
  assert.equal(roomTray.icon, null);
  assert.equal(roomTray.menu, null);
  await until(() => js('!appAway&&frameRequest'), 'resume room', transitionTimeout);
}

// Lose the first subscription without simulating the replacement renderer.
// The second panel has to boot, draw and complete the real room handshake.
async function checkMacSubscriptionRecovery() {
  const handlers = ipcMain.listeners('pet:subscribed');
  assert.equal(handlers.length, 1);
  const panels = [];
  const track = (_event, win) => panels.push(win);
  let dropped = 0;
  let dropAll = false;
  function intercept(event) {
    if (dropAll || !dropped) {
      dropped++;
      return;
    }
    handlers[0](event);
  }
  const shownBefore = petShows;
  const audioBefore = starts;
  app.on('browser-window-created', track);
  ipcMain.off('pet:subscribed', handlers[0]);
  ipcMain.on('pet:subscribed', intercept);
  try {
    const tripId = await js('nextTripId');
    await key(room, 'd');
    await until(() => visible(pet) && js("away === 'electron'"), 'replacement after lost subscription', 12000);
    assert.equal(dropped, 1);
    assert.equal(panels.length, 2);
    assert.ok(panels[0].isDestroyed());
    assert.equal(pet, panels[1]);
    assert.equal(await petJs('petTripId'), tripId);
    assert.equal(petShows, shownBefore + 1);
    assert.equal(starts, audioBefore + Number(hasAudio));
    await key(room, 'd');
    await until(() => pet.isDestroyed() && !listening && js('!away && !pendingTrip'), 'recall replacement');

    dropAll = true;
    await key(room, 'd');
    await until(() => dropped >= 2, 'intercept before cancellation');
    await key(room, 'd');
    await until(() => pet.isDestroyed() && js('!away && !pendingTrip'), 'cancel pending panel');
    await sleep(2800);
    assert.equal(panels.length, 3, 'a cancelled panel must not be recreated');

    const expected = await js(`(() => {
      window.handoffFailures = [];
      oneJellyRoom.onDeskFailed(({ tripId, reason }) => handoffFailures.push([tripId, reason]));
      return nextTripId;
    })()`);
    const start = performance.now();
    await key(room, 'd');
    await until(() => js('handoffFailures.length && !away && !pendingTrip'), 'double subscription loss', 12000);
    assert.deepEqual(await js('handoffFailures'), [[expected, 'timeout-subscribe']]);
    assert.equal(panels.length, 5, 'only one replacement per trip');
    assert.ok(panels.every(win => win.isDestroyed()));
    assert.equal(petShows, shownBefore + 1);
    assert.equal(starts, audioBefore + Number(hasAudio));
    console.log('PASS Mac subscription recovery, cancellation and bounded failure', Math.round(performance.now() - start), 'ms');
  } finally {
    app.off('browser-window-created', track);
    ipcMain.off('pet:subscribed', intercept);
    ipcMain.on('pet:subscribed', handlers[0]);
  }
}

async function test() {
  await until(() => visible(room), 'first room paint');
  assert.equal(app.getName(), 'OneJelly');
  assert.equal(app.getPath('userData'), profile);
  assert.equal(path.basename(callbacks.executable), isMac ? 'OneJellyAudio' : 'OneJellyAudio.exe');
  assert.equal(supportsAudioTap('14.1.2'), false);
  assert.equal(supportsAudioTap('14.2'), true);
  assert.equal(supportsAudioTap('26.0.1'), true);
  assert.equal(earlyShow, false, 'window was visible during save load');
  assert.equal(await js('gameStarted && context.getImageData(332,252,1,1).data[3]===255'), true);
  assert.equal(await js("typeof deskHint"), 'undefined');
  await js(`g=fresh(); g.stage='name'; g.name='桃冻'; g.gender=0; g.music=false;
    arrive(g,Date.now()); settle('rug',true); pet.untilWake=Date.now()+3600000;
    pet.nextAct=pet.nextTalk=t+3600000; redraw()`);
  if (isMac) {
    const template = createMenuBarIcon();
    assert.equal(template.isEmpty(), false);
    assert.ok(template.isTemplateImage());
    assert.deepEqual(template.getSize(), { width: 18, height: 18 });
    assert.ok(Menu.getApplicationMenu().items.length > 0);
  }
  await minimize();
  assert.deepEqual(roomTray.menu.items.filter(i => i.label).map(i => i.label), ['显示小屋', '退出']);
  if (isMac) roomTray.menu.items[0].click();
  else minimizedIcon.emit('click');
  await restored();
  console.log('PASS delayed startup and tray restore');

  if (isMac) {
    await minimize();
    app.emit('activate', {}, true);
    await restored();
    await key(room, 'd', 4); // Command+D is never a summon.
    assert.equal(await js('!!away'), false);
    assert.equal(starts, 0);
    console.log('PASS menu bar template, Dock activation and Command key guard');
  }

  // Never reveal a pet window after a panel supersedes a pending request.
  await js('takeOutside(); show("calendar")');
  await until(() => pet?.isDestroyed(), 'cancel before first paint');
  assert.equal(petShows, 0);
  await js('show("")');

  // Cancel a loading panel and start its successor in the same JS turn.
  // The old panel must neither present itself nor steal the new subscription.
  // Alternate between normal frames and a missing animation acknowledgement.
  // The main process always needs a real painted mask before showing the pet.
  const callbacksForFrame = ipcMain.listeners('pet:ready');
  assert.equal(callbacksForFrame.length, 1);
  for (let i = 0; i < 8; ++i) {
    const suppressFrame = i % 2 === 0;
    if (suppressFrame) ipcMain.off('pet:ready', callbacksForFrame[0]);
    try {
      const replacement = await js(`(() => {
        takeOutside();
        backHome();
        takeOutside();
        return pendingTrip.tripId;
      })()`);
      await until(() => visible(pet) && js("away === 'electron'"), 'immediate reopen ' + i);
      assert.equal(await petJs('petTripId'), replacement);
      assert.equal(petShows, i + 1);
      assert.equal(starts, 0);
      await key(room, 'd');
      await until(() => pet.isDestroyed() && js('!away && !pendingTrip'), 'replacement recall ' + i);
    } finally {
      if (suppressFrame) ipcMain.on('pet:ready', callbacksForFrame[0]);
    }
  }
  console.log('PASS 8 immediate reopens (4 with missing frame acknowledgement)');

  for (const opts of ['{fromDrag:true,anchor:{x:42,y:76}}', '{fromDrag:false}']) {
    await js('takeOutside(' + opts + ')');
    await until(() => visible(pet), 'non-keyboard trip');
    await key(room, 'r');
    await sleep(50);
    assert.equal(starts, 0, 'drag and bridge trips must not start the listener');
    assert.equal(await petJs('rhythm===null'), true);
    await key(room, 'd');
    await until(() => pet.isDestroyed(), 'non-keyboard recall');
  }
  if (isMac) await checkMacSubscriptionRecovery();
  await key(room, 'd');
  await until(() => visible(pet), 'D opens desktop pet');
  if (isMac) assert.equal(pet.isVisibleOnAllWorkspaces(), true);
  if (hasAudio) {
    await until(() => listening, 'D opens audio');
    await until(() => petJs('!!rhythm'), 'pet received listener status');
    callbacks.onLevels({ bass: .18, mid: .02, high: .003, level: .19 });
    await until(() => petJs('rhythm.pose(performance.now())?.jump>2'), 'beat reaction');
    await key(room, 'r');
    await until(() => !listening && petJs('!rhythm'), 'room R stops audio');
    await key(pet, 'r');
    await until(() => listening, 'desk R restarts audio');
  }
  await minimize();
  assert.equal(visible(pet), true);
  const rhythmItem = () => roomTray.menu.items.find(item => item.type === 'checkbox');
  if (hasAudio) {
    assert.equal(rhythmItem().checked, true);
    callbacks.onStatus('unavailable'); // The helper is still reconnecting.
    assert.equal(rhythmItem().checked, true);
    listening = false;
    callbacks.onFailure(); // A denied permission stops the process.
    assert.equal(rhythmItem().checked, false);
    await key(pet, 'r');
    await until(() => listening && rhythmItem().checked, 'one R retries after denial');
    rhythmItem().click();
    assert.equal(listening, false);
    rhythmItem().click();
    assert.equal(listening, true);
    console.log('PASS D-only audio, room and pet toggles, and tray audio control');
  } else {
    await key(pet, 'r');
    assert.equal(rhythmItem(), undefined);
    assert.equal(starts, 0);
    console.log('PASS D and R without audio support or permission prompts');
  }

  // A move and a release in one event-loop turn must retain the entire delta.
  await petJs(`window.pointer=(type,x,y)=>petCanvas.dispatchEvent(new PointerEvent(type,{
    pointerId:42,button:0,clientX:110,clientY:136,screenX:x,screenY:y,bubbles:true
  }));true`);
  const display = screen.getDisplayMatching(pet.getBounds());
  const b = pet.getBounds();
  const dx = b.x > display.workArea.x + 120 ? -65 : 65;
  await petJs('pointer("pointerdown",100,100);pointer("pointermove",110,100);pointer("pointerup",' + (100 + dx) + ',100)');
  await until(() => Math.abs(pet.getBounds().x - b.x - dx) <= 2, 'final drag delta');
  await petJs('pointer("pointerdown",100,100);pointer("pointermove",110,100);window.dispatchEvent(new Event("blur"))');
  assert.equal(await petJs('pointerId===null&&!isDragging'), true);
  assert.equal(await petJs('lastClickAt'), 0);
  await petJs('window.oneJellyPet.recall()').catch(() => {});
  await restored();
  await until(() => pet.isDestroyed() && !listening && js('!away'), 'stop on recall');
  console.log('PASS fast drag, blur, recall from tray and listener shutdown');

  await key(room, 'd');
  await until(() => visible(pet) && listening === hasAudio, 'reopen');
  pet.destroy();
  await until(() => !listening && js('!away'), 'external close');
  await minimize();
  reachedTrayQuit = true;
  console.log('PASS external close and tray quit');
  roomTray.menu.items.find(i => i.label === '退出').click();
}

app.on('activate', () => events.push('activate'));
app.on('browser-window-created', (_, win) => {
  const name = room ? 'pet' : 'room';
  win.on('show', () => shown.add(win));
  win.on('hide', () => shown.delete(win));
  for (const type of ['show', 'hide', 'focus', 'blur', 'minimize', 'restore']) {
    win.on(type, () => events.push(name + ':' + type));
  }
  if (!room) {
    room = win;
    room.once('show', () => { earlyShow = !loaded; });
  } else {
    pet = win;
    win.once('show', () => { petShows++; });
  }
});
setTimeout(() => app.exit(2), isMac ? 180000 : 45000).unref();
require('../src/main/index');
app.whenReady().then(test).catch(error => {
  console.error(error);
  app.exit(1);
});

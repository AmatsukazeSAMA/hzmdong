'use strict';

// Run both standalone renderers in isolated Chromium sessions without the native save bridge.
const { app, BrowserWindow, ipcMain } = require('electron');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');

const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'onejelly-render-'));
app.setPath('userData', profile);

function checkRoom() {
  function expect(ok, message) {
    if (!ok) throw new Error(message);
  }
  const errors = [];
  window.addEventListener('error', event => errors.push(event.message));
  now = new Date(2026, 11, 28, 12).getTime();
  t = 20000;
  g = fresh();
  g.music = false;
  g.stage = 'name';
  arrive(g, now);
  settle('rug', true);

  // Invalid cross-tab events must be harmless, and valid updates must still work.
  const send = newValue => window.dispatchEvent(new StorageEvent('storage', { key: SLOT, newValue }));
  const before = g;
  for (const raw of ['{', 'null', '{}', '{"stage":"live","layout":[]}']) send(raw);
  expect(g === before && !errors.length, 'Bad storage event changed the game or threw');
  send(JSON.stringify({ ...g, name: '星冻' }));
  expect(g.name === '星冻', 'Valid storage event was ignored');

  flatLayout('egg0', 210, 266, 'floor');
  putDown('egg0', 85, 234);
  expect(g.layout.egg0?.join() === '210,266', 'Egg jumped to its rack through the door');
  putDown('egg0', ...eggSpot(0));
  expect(!g.layout.egg0 && g.stock.egg0 === 'egg', 'Egg failed to dock');
  flatLayout('fruit', 210, 266, 'floor');
  putDown('fruit', 85, 234);
  expect(!g.layout.fruit && g.stock.fruit, 'Fridge rejected a shelf item');

  for (const toPet of [true, false]) {
    g.tumbler = { full: true, sink: true };
    room.tap = true;
    if (toPet) putDown('glass', pet.x, pet.y - 12);
    else putDown('glass', 142, 114);
    expect(!room.tap && !g.tumbler.sink && g.tumbler.full !== toPet, 'Wrong tap or cup state');
    dropLayout('glass');
  }

  settle('chair', true);
  for (const key of shelfBooks) expect(!movable(key), 'Books should remain fixed');
  press('book', 359, 191);
  expect(reading('book'), 'Tapping a book near the desk should start reading');
  settle('rug', true);
  room.cab = 3;
  putDown('ball', 166, 226);
  expect(stowed('ball') && hit(166, 222) === 'ball', 'Ball was not reachable in open drawer');
  room.cab = -1;
  activity('toy', true, true);
  expect(hit(166, 222) !== 'ball' && pet.at !== 'toy', 'Hidden ball can still be used');

  g.refuses = true;
  g.refusedAt = now - PEACE_DELAY + 1;
  check();
  expect(g.refuses, 'Peace triggered too soon');
  now++;
  check();
  expect(!g.refuses && room.heart, 'No heart on timed reconciliation');
  g.refuses = true;
  g.refusedAt = now;
  g.plate.food = 'tomato';
  eatPlate('plate');
  expect(!g.refuses && g.plate.dirty, 'Finishing a plated meal should restore trust');

  // Keep simulation time fixed. Returning to the original scene must restore every pixel.
  g.lightDial = 0.5;
  redraw();
  const frame = world.slice();
  const identical = () => world.every((pixel, i) => pixel === frame[i]);
  redraw();
  expect(identical(), 'Cached redraw changed pixels');
  g.lightDial = 1;
  redraw();
  expect(!identical(), 'Night lighting stayed stale');
  g.lightDial = 0.5;
  g.lamp = !g.lamp;
  redraw();
  expect(!identical(), 'Lamp change stayed stale');
  g.lamp = !g.lamp;
  redraw();
  expect(identical(), 'Lighting failed to return to the original frame');
  const home = [pet.x, pet.y];
  pet.x += 45;
  redraw();
  expect(!identical(), 'Moving pet left a stale frame');
  [pet.x, pet.y] = home;
  redraw();
  expect(identical(), 'Pet left pixels behind');
  expect(!errors.length, errors.join(', '));
  return document.title;
}

async function checkRoomFirstPaint(recovery) {
  const win = new BrowserWindow({
    show: false,
    webPreferences: {
      sandbox: true, contextIsolation: true, backgroundThrottling: false,
      partition: 'room-paint-' + recovery,
      preload: path.resolve(__dirname, '../src/preload/roomPreload.js')
    }
  });
  const wc = win.webContents;
  const js = code => wc.executeJavaScript(code);
  const pending = Promise.withResolvers();
  ipcMain.handle('save:load', () => pending.promise);
  ipcMain.handle('save:write', () => ({ ok: true }));
  let paints = 0;
  const count = event => { if (event.sender === wc) paints++; };
  ipcMain.on('room:painted', count);
  try {
    await win.loadFile(path.resolve(__dirname, '../src/renderer/room.html'));
    await js('window.requestAnimationFrame = () => 0; true');
    await new Promise(resolve => setTimeout(resolve, 300));
    assert.equal(paints, 0, 'No window before load finishes');
    const paint = once(ipcMain, 'room:painted', { signal: AbortSignal.timeout(4000) });
    pending.resolve(recovery ? { status: 'corrupt', hasBackup: true } : { status: 'first-run' });
    const [event] = await paint;
    assert.equal(event.sender, wc);
    assert.equal(paints, 1);
    assert.equal(await js('gameStarted'), !recovery);
    assert.equal(await js('!document.getElementById("saveRecovery").hidden'), recovery);
    if (!recovery) assert.equal(await js('context.getImageData(332,252,1,1).data[3]'), 255);
    console.log('PASS hidden ' + (recovery ? 'recovery' : 'room') + ' after delayed save without animation callbacks');
  } finally {
    ipcMain.removeListener('room:painted', count);
    ipcMain.removeHandler('save:load');
    ipcMain.removeHandler('save:write');
    win.destroy();
  }
}

// Reproduce a hidden panel with no display callbacks. The room can open the
// pet even when the OS hasn't started delivering requestAnimationFrame yet.
async function checkPetFirstPaint() {
  const win = new BrowserWindow({
    show: false, width: 220, height: 220, frame: false, transparent: true,
    webPreferences: {
      sandbox: true, contextIsolation: true, backgroundThrottling: false,
      preload: path.resolve(__dirname, '../src/preload/petPreload.js')
    }
  });
  const wc = win.webContents;
  const js = code => wc.executeJavaScript(code);
  try {
    const subscribed = once(ipcMain, 'pet:subscribed', { signal: AbortSignal.timeout(8000) });
    await win.loadFile(path.resolve(__dirname, '../src/renderer/pet.html'));
    assert.equal((await subscribed)[0].sender, wc);
    await js('window.requestAnimationFrame = window.setTimeout = () => 0; true');
    const options = { signal: AbortSignal.timeout(4000) };
    const signal = once(ipcMain, 'pet:mask', options);
    wc.send('pet:state', { tripId: 42, state: { hue: 2, dirt: 0, name: '桃冻' } });
    const [maskEvent, mask] = await signal;
    assert.equal(maskEvent.sender, wc);
    assert.equal(await js('petTripId'), 42);
    assert.equal(mask.length, Math.ceil(110 * 110 / 8));
    assert.equal(mask[0], 0);
    const center = 68 * 110 + 55;
    assert.ok(mask[center >> 3] & (1 << (center & 7)));
    assert.equal(await js('ctx.getImageData(55, 68, 1, 1).data[3]'), 255);
    console.log('PASS hidden pet first paint and hit mask without animation callbacks');
  } finally {
    win.destroy();
  }
}

async function run() {
  for (const file of ['../../index.html', '../src/renderer/room.html']) {
    const win = new BrowserWindow({
      show: false,
      webPreferences: { partition: 'room-test-' + path.basename(file), sandbox: true }
    });
    try {
      await win.loadFile(path.resolve(__dirname, file));
      const version = await win.webContents.executeJavaScript('(' + checkRoom.toString() + ')()');
      console.log('PASS', file, version);
    } finally {
      win.destroy();
    }
  }
  await checkRoomFirstPaint(false);
  await checkRoomFirstPaint(true);
  await checkPetFirstPaint();
}
app.on('window-all-closed', () => {});
app.whenReady().then(run).then(() => app.exit(0)).catch(error => {
  console.error(error);
  app.exit(1);
});

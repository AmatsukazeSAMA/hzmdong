'use strict';

// Run both standalone renderers in isolated Chromium sessions without the native save bridge.
const { app, BrowserWindow } = require('electron');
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

  // 2.12.8: reserve the chair while the pet approaches, but don't draw it
  // as seated in midair. A stand can hold a single item across reloads.
  pet.move = { points: [[290, 275], place('chair')] };
  expect(petOnChair(true) && !petOnChair(), 'Chair reservation lost during a hop');
  pet.move = null;
  expect(!findDecor('flowers', 446, 244), 'Flowers displaced the radio');
  flatLayout('radio', 202, 322, 'floor');
  const stand = findDecor('flowers', 446, 244);
  expect(stand?.join() === '446,244,stand', 'Empty stand rejected flowers');
  relocateProp('flowers', stand);
  expect(!findDecor('lamp', 446, 244), 'Stand accepted a second object');
  expect(house(JSON.parse(JSON.stringify(g))).furn.flowers?.join() === stand.join(), 'Daisy lost on reload');
  expect(!clearFloorArt('ball', 337, 230), 'Ball can clip through the desk');
  expect(!errors.length, errors.join(', '));
  return document.title;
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
}
app.on('window-all-closed', () => {});
app.whenReady().then(run).then(() => app.exit(0)).catch(error => {
  console.error(error);
  app.exit(1);
});

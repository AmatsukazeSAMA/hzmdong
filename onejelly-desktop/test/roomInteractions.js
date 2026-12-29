'use strict';

// Use Chromium's input path (including pointer capture) in a hidden Electron room.
// The real preload and save store use a temporary profile, never the player's save.
const { app, BrowserWindow, ipcMain } = require('electron');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createSaveStore } = require('../src/main/saveStore');

const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'onejelly-input-'));
app.setPath('userData', profile);
app.commandLine.appendSwitch('mute-audio');
const store = createSaveStore(path.join(profile, 'save'));
ipcMain.handle('save:load', () => store.load());
ipcMain.handle('save:write', (_, data) => store.write(data));

function setup() {
  window.errors = [];
  window.addEventListener('error', e => errors.push(e.message));
  window.resetRoom = () => {
    g = fresh();
    g.stage = 'name';
    g.name = '桃冻';
    g.gender = 0;
    g.music = false;
    arrive(g, Date.now());
    stopActivity();
    settle('rug', true);
    pet.untilWake = Date.now() + 3600000;
    pet.nextAct = pet.nextTalk = t + 3600000;
    room.cab = -1;
    carry = null;
    show('');
    redraw();
  };
  // Inspect the very first room paint when the fridge closes. A later correct
  // frame would otherwise hide missing food or a pet drawn in panel coordinates.
  const paint = redraw;
  const drawHeld = held;
  window.paints = [];
  let frame;
  redraw = () => {
    frame = panel ? null : {};
    paint();
    if (frame) paints.push(frame);
    frame = null;
  };
  held = (key, x, y, ...rest) => {
    if (frame && pixels === world) frame.held = [key, x, y];
    return drawHeld(key, x, y, ...rest);
  };
  resetRoom();
}

async function run() {
  const win = new BrowserWindow({
    show: false, width: 1100, height: 800,
    webPreferences: {
      preload: path.join(__dirname, '../src/preload/roomPreload.js'),
      partition: 'room-input', contextIsolation: true, sandbox: true, backgroundThrottling: false, offscreen: true
    }
  });
  const wc = win.webContents;
  const js = expression => wc.executeJavaScript(expression);
  async function load() {
    await win.loadFile(path.join(__dirname, '../src/renderer/room.html'));
    await js('new Promise(resolve => { const id = setInterval(() => { if (gameStarted) { clearInterval(id); resolve(true); } }, 10); })');
    assert.equal(await js('!!desktopApi'), true, 'Missing Electron preload');
  }
  const input = (type, p) => wc.debugger.sendCommand('Input.dispatchMouseEvent', {
    type, ...p, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1
  });
  function point([x, y], overlay = false) {
    return js('(() => {const r = ' + (overlay ? 'paperView' : 'canvas') + '.getBoundingClientRect(); return {' +
      'x:r.left+r.width*' + (overlay ? x / 464 : (x + 100) / 664) +
      ',y:r.top+r.height*' + (overlay ? y / 400 : (y + 8) / 504) + '}})()');
  }
  async function grab(key, start, overlay = false) {
    await input('mousePressed', await point(start, overlay));
    assert.equal(await js('drag?.k'), key, 'Wrong target at ' + start);
  }
  async function dragItem(key, start, end, overlay = false) {
    await grab(key, start, overlay);
    const p = await point(end || start, !end && overlay);
    if (end) await input('mouseMoved', p);
    await input('mouseReleased', p);
    assert.equal(await js('!drag && !fingers.size && !pinch'), true, 'Stuck drag for ' + key);
  }

  try {
    await load();
    wc.debugger.attach('1.3');
    await js('(' + setup.toString() + ')()');

    for (const [key, start, end] of [
      ['fruit', [142, 243], null], ['solid', [120, 191], [201, 148]], ['peek', [173, 111], [204, 286]]
    ]) {
      await js('resetRoom();' + (key === 'peek' ? 'settle("fridge",true);' : '') + 'show("fridge");paints.length=0');
      await dragItem(key, start, end, true);
      const first = await js('paints[0]?.held');
      assert.equal(first?.[0], key === 'peek' ? 'pet' : key, 'Wrong handoff on first frame');
      if (end) assert.deepEqual(first.slice(1), [end[0], end[1] + 4], 'Wrong handoff coordinates');
    }
    await js('resetRoom()');
    await dragItem('duck', [77, 297], [318, 295]);
    await dragItem('pet', [239, 259], [190, 369]);
    await dragItem('sketch', [190, 369], [277, 290]);
    assert.equal(await js('support("sketch")'), 'floor');
    assert.equal(await js('hit(g.layout.duck[0],g.layout.duck[1]-8)'), 'duck', 'Artist covered a floor item');

    await js('resetRoom()');
    await dragItem('duck', [77, 297], [339, 255]);
    assert.equal(await js('zoneOf("duck")'), 'chair');
    await dragItem('pet', [239, 259], [190, 369]);
    assert.equal(await js('room.running'), 'draw');
    await js('pet.since=t-3000;activityFrame()');
    // Check both a side change and the desk. The drag preview should use the
    // final seat without moving any live game data before the pointer goes up.
    await js(`window.artistPos=null;const drawPet=displayPet;
      displayPet=()=>{if(pet.at==='draw')artistPos=[pet.x+ox-100,pet.y+oy-8];drawPet()};true`);
    for (const end of [[451, 331], [346, 212]]) {
      await grab('sketch', await js('off("sketch",190,370)'));
      const saved = await js('JSON.stringify([g.furn,pet.x,pet.y,g.layout.duck])');
      const p = await point(end);
      await input('mouseMoved', p);
      const preview = await js('redraw();artistPos');
      assert.deepEqual(await js('JSON.stringify([g.furn,pet.x,pet.y,g.layout.duck])'), saved);
      await input('mouseReleased', p);
      assert.deepEqual(await js('[pet.x,pet.y]'), preview, 'Artist jumped when released');
    }
    assert.equal(await js('support("sketch")'), 'desk');
    assert.deepEqual(await js('[pet.x,pet.y]'), await js('place("draw")'));
    assert.notEqual(await js('zoneOf("duck")'), 'chair', 'Drawing pet sat on the duck');
    assert.equal(await js('hit(g.layout.duck[0],g.layout.duck[1]-8)'), 'duck');
    for (const done of [false, true]) {
      if (done) await js('pet.since=t-8000;activityFrame()');
      const before = await js('g.canvas.subject');
      await grab('sketch', await js('off("sketch",190,370)'));
      for (const xy of [[190, -50], [190, 552], [-170, 310], [640, 310], [190, 320]]) {
        await input('mouseMoved', await point(xy));
        // Force paints even on machines that throttle invisible browser windows.
        assert.equal(await js('redraw();redraw();drag?.moved'), true);
      }
      await input('mouseReleased', await point([190, -50]));
      assert.equal(await js('g.canvas.subject'), before);
      assert.equal(await js('support("sketch")'), 'desk', 'Invalid drop moved the drawing');
    }

    await js('resetRoom()');
    await dragItem('duck', [77, 297], [227, 385]);
    await dragItem('pet', [239, 259], [190, 369]);
    assert.deepEqual(await js('[hit(227,378),hit(146,372),hit(190,372)]'), ['duck', 'potted', 'sketch']);
    await js('resetRoom()');
    for (const action of ['blur', 'escape', 'lost', 'cancel']) {
      await grab('glass', [142, 114]);
      const end = await point([315, 298]);
      await input('mouseMoved', end);
      if (action === 'escape') await wc.debugger.sendCommand('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape' });
      if (action === 'blur') await js('window.dispatchEvent(new Event("blur"))');
      if (action === 'cancel') await js('sky.dispatchEvent(new PointerEvent("pointercancel",{pointerId:drag.id}))');
      if (action === 'lost') {
        await js('sky.releasePointerCapture(drag.id)');
        await input('mouseMoved', await point([316, 298]));
      }
      await input('mouseReleased', end);
      assert.equal(await js('!drag && !fingers.size && !g.layout.glass'), true, action + ' committed a canceled drop');
    }

    // A second finger changes the gesture to camera control, never a drop.
    const touch = async (type, points) => wc.debugger.sendCommand('Input.dispatchTouchEvent', {
      type, touchPoints: await Promise.all(points.map(async (p, id) => ({ id, ...await point(p) })))
    });
    await touch('touchStart', [[142, 114]]);
    await touch('touchMove', [[201, 249]]);
    assert.equal(await js('drag?.k'), 'glass');
    await touch('touchStart', [[201, 249], [310, 271]]);
    assert.equal(await js('!drag && !!pinch'), true);
    await touch('touchEnd', []);
    assert.equal(await js('!drag && !pinch && !fingers.size && !g.layout.glass'), true);

    await dragItem('lamp', [416, 209], [446, 233]);
    assert.deepEqual(await js('[support("lamp"),zoneOf("radio")]'), ['stand', 'desk']);
    await dragItem('radio', [416, 215], [446, 233]);
    assert.equal(await js('!g.layout.radio && !g.furn.lamp'), true);

    await dragItem('cab', [189, 205]);
    await dragItem('plate', [180, 231], [315, 298]);
    await dragItem('fridge', [92, 214]);
    await dragItem('solid', [120, 191], [315, 298], true);
    assert.equal(await js('g.plate.food'), 'tomato');
    await dragItem('plate', [330, 298], [185, 278]);
    assert.equal(await js('g.plate.food'), 'tomato', 'Dish rim lost its food');
    const plate = await js('[g.plate.x,g.plate.y]');
    assert.notDeepEqual(plate, [315, 298]);
    await dragItem('serving1', plate, [201, 148]);
    assert.deepEqual(await js('[g.plate.food,g.plate.x,kind(boardKey())]'), ['', plate[0], 'tomato']);
    await dragItem('knife', [207, 90], [196, 146]);
    await dragItem('board', [185, 152], [220, 355]);
    assert.equal(await js('support("board")'), 'floor');
    assert.equal(await js('kind(boardKey())'), 'sliceTomato');
    assert.deepEqual(await js('pointOf(boardKey())'), await js('loc("board")'));
    assert.deepEqual(await js('pointOf("knife")'), await js('knifeRest()'));

    await js('resetRoom()');
    // A short drag lifts just the object. A deliberate hold moves its support as well.
    await dragItem('duck', [77, 297], [201, 148]);
    assert.equal(await js('zoneOf("duck")'), 'board');
    await grab('duck', [201, 140]);
    await js('drag.started-=500');
    const boardPoint = await point([220, 355]);
    await input('mouseMoved', boardPoint);
    assert.equal(await js('drag.k'), 'board');
    await input('mouseReleased', boardPoint);
    assert.deepEqual(await js('g.layout.duck'), await js('loc("board")'));
    await js('resetRoom()');
    // A tomato on the worktop must leave the blade reachable, even off the board.
    await dragItem('board', [201, 148], [450, 335]);
    await dragItem('knife', [207, 90], [191, 142]);
    const blade = await js('g.layout.knife');
    await dragItem('fridge', [92, 214]);
    await dragItem('solid', [120, 191], blade, true);
    const tomato = await js('g.layout.solid');
    assert.ok(tomato && await js('kind("solid")==="tomato"'));
    assert.notDeepEqual(tomato, blade);
    await dragItem('knife', [blade[0] + 5, blade[1] - 2], [207, 90]);
    await dragItem('solid', [tomato[0], tomato[1] - 8], [315, 298]);

    await js('resetRoom()');
    await dragItem('knife', [207, 90], [266, 405]);
    assert.equal(await js('hit(...g.layout.knife)'), 'knife', 'Ball covered knife');
    await dragItem('duck', [77, 297], [228, 282]);
    assert.equal(await js('hit(g.layout.duck[0],g.layout.duck[1]-8)'), 'duck', 'Pet blocked placed object');

    await js('changeZoom(1.4,innerWidth/2,innerHeight/2)');
    await grab('glass', [142, 114]);
    await input('mouseReleased', await point([315, 298]));
    assert.equal(await js('!!g.layout.glass && !carry'), true, 'Fast zoomed drop became a tap');
    assert.deepEqual(await js('errors'), []);
    const layout = await js('g.layout');
    await js('save(g)');
    await store.flush();
    await load();
    assert.deepEqual(await js('g.layout'), layout, 'Restart changed item positions');
    console.log('PASS Electron room input, visibility, cancellation and persistence');
  } finally {
    win.destroy();
  }
}

app.on('window-all-closed', () => {});
setTimeout(() => { console.error('Room input test timed out'); app.exit(1); }, 60000).unref();
app.whenReady().then(run).then(() => app.exit(0)).catch(error => {
  console.error(error);
  app.exit(1);
});

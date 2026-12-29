'use strict';

const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const APP_ROOT = path.resolve(__dirname, '..');
const DEFAULT_EXE = path.join(APP_ROOT, 'node_modules', 'electron', 'dist', 'electron.exe');
const targetExe = process.argv[2] ? path.resolve(process.argv[2]) : DEFAULT_EXE;
const isPackagedExe = path.basename(targetExe).toLowerCase() !== 'electron.exe';

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function fetchTargets(port) {
  const res = await fetch(`http://127.0.0.1:${port}/json/list`);
  if (!res.ok) throw new Error(`CDP HTTP ${res.status}`);
  return res.json();
}

async function waitForTarget(port, predicate, timeoutMs = 15000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const list = await fetchTargets(port);
      const found = list.find(predicate);
      if (found) return found;
    } catch {
      // Retry until ready.
    }
    await sleep(100);
  }
  throw new Error('Timed out waiting for CDP target');
}

async function waitForNoTarget(port, predicate, timeoutMs = 8000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const list = await fetchTargets(port);
      if (!list.some(predicate)) return;
    } catch {
      return;
    }
    await sleep(100);
  }
  throw new Error('Timed out waiting for CDP target to close');
}

class CdpClient {
  constructor(wsUrl) {
    this.wsUrl = wsUrl;
    this.nextId = 1;
    this.pending = new Map();
    this.ws = null;
  }

  async connect() {
    this.ws = new WebSocket(this.wsUrl);
    await new Promise((resolve, reject) => {
      this.ws.addEventListener('open', resolve, { once: true });
      this.ws.addEventListener('error', reject, { once: true });
    });
    this.ws.addEventListener('close', () => {
      for (const { reject } of this.pending.values()) {
        reject(new Error('CDP WebSocket closed'));
      }
      this.pending.clear();
    });
    this.ws.addEventListener('message', (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(msg.error.message || JSON.stringify(msg.error)));
        else resolve(msg.result);
      }
    });
  }

  send(method, params = {}) {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  async eval(expression) {
    const res = await this.send('Runtime.evaluate', {
      expression,
      awaitPromise: true,
      returnByValue: true
    });
    if (res.exceptionDetails) {
      throw new Error(res.exceptionDetails.exception?.description || res.exceptionDetails.text || 'Eval error');
    }
    return res.result?.value;
  }

  async waitEval(expression, timeoutMs = 10000) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      try {
        const v = await this.eval(expression);
        if (v) return v;
      } catch (err) {
        if (!/Execution context was destroyed|Cannot find context/i.test(err.message)) throw err;
      }
      await sleep(80);
    }
    throw new Error('Timed out waiting for condition: ' + expression);
  }

  async close() {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.close();
    }
  }
}

function launchApp(userDataDir, port, extraArgs = []) {
  const args = [];
  if (!isPackagedExe) args.push(APP_ROOT);
  args.push(`--user-data-dir=${userDataDir}`, `--remote-debugging-port=${port}`, ...extraArgs);
  const child = spawn(targetExe, args, {
    cwd: isPackagedExe ? path.dirname(targetExe) : APP_ROOT,
    stdio: ['ignore', 'pipe', 'pipe']
  });
  let logs = '';
  child.stdout.on('data', (d) => { logs += d.toString(); });
  child.stderr.on('data', (d) => { logs += d.toString(); });
  return { child, getLogs: () => logs };
}

async function waitForExit(child, timeoutMs = 25000) {
  if (child.exitCode !== null) return child.exitCode;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      try { child.kill('SIGKILL'); } catch {}
      reject(new Error('Process did not exit in time'));
    }, timeoutMs);
    child.once('exit', (code) => {
      clearTimeout(timer);
      resolve(code);
    });
  });
}

async function safeCleanup(dir) {
  for (let i = 0; i < 6; i++) {
    try {
      fs.rmSync(dir, { recursive: true, force: true });
      return;
    } catch {
      await sleep(250);
    }
  }
}

function makeLiveSave(overrides = {}) {
  const now = Date.now();
  return {
    house: 2,
    kitchen22: true,
    stage: 'live',
    hue: 2,
    generation: 0,
    tray: true,
    cup: true,
    filled: true,
    elapsed: 60000,
    since: 0,
    day: 20261228,
    stock: { solid: 'tomato', veg: 'carrot', loaf: 'toast', fruit: 'apple', liquid: 'milk', egg0: 'egg', egg1: 'egg', egg2: 'egg' },
    extra: {},
    foods: {},
    surfaces: {},
    nextFood: 0,
    pan: '',
    fry: 0,
    oven: '',
    bake: 0,
    ovenOpen: false,
    meal: now,
    drink: now,
    bath: now,
    born: now - 86400000,
    ill: 0,
    until: 0,
    death: 0,
    sleepAt: 23 * 60 + 50,
    wakeAt: 6 * 60,
    layout: {},
    dishDrawerOpen: false,
    letters: [],
    outbox: [],
    lastReplyDay: 0,
    paper: null,
    lastNote: 0,
    scribble: null,
    blind: false,
    music: false,
    lamp: true,
    picture: 0,
    chair: false,
    gender: 1,
    name: '青冻',
    favorites: [],
    moves: [],
    refuses: false,
    pricks: 0,
    lastPrickAt: null,
    plate: { where: 'drawer', x: 180, y: 231, food: '', dirty: false, served: 0, slot: 0 },
    plate2: { where: 'drawer', x: 205, y: 218, food: '', dirty: false, served: 0, slot: 1 },
    napUntil: 0,
    restedUntil: 0,
    tumbler: { sink: false, full: false },
    habits: { bare: 0, played: now, good: 0 },
    study: null,
    heatAt: 0,
    rinsing: false,
    soaked: false,
    canvas: { progress: 0 },
    ...overrides
  };
}

async function runTests() {
  console.log(`Running E2E against: ${targetExe} (packaged=${isPackagedExe})`);
  const results = [];
  const record = (name, ok, detail = '') => {
    results.push({ name, ok, detail });
    console.log(`${ok ? 'PASS' : 'FAIL'}: ${name}${detail ? ' - ' + detail : ''}`);
  };

  // --- TEST 1: Core gameplay, hatching, Chinese naming, feeding, cooking, bathing, letter, nap, persistence ---
  {
    const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'oj-e2e-core-'));
    const port = 9241;
    const { child, getLogs } = launchApp(userData, port);
    try {
      const roomTarget = await waitForTarget(port, (t) => t.url.includes('room.html'));
      const room = new CdpClient(roomTarget.webSocketDebuggerUrl);
      await room.connect();

      // Wait for gameStarted
      await room.waitEval(`typeof gameStarted !== 'undefined' && gameStarted === true`);

      // Verify security isolation
      const sec = await room.eval(`({ hasRequire: typeof require !== 'undefined', hasProcess: typeof process !== 'undefined', hasRoomApi: Boolean(window.oneJellyRoom) })`);
      assert.equal(sec.hasRequire, false);
      assert.equal(sec.hasProcess, false);
      assert.equal(sec.hasRoomApi, true);

      // Hatch -> Chinese name -> Live -> Feed -> Cook -> Bath -> Letter -> Nap reply -> Next gen
      const flow = await room.eval(`(async () => {
        if (g.stage !== 'start') throw new Error('Expected start stage');
        g.filled = true; g.elapsed = CHILL;
        hatch();
        if (g.stage !== 'name') throw new Error('Hatch failed');
        given.value = '露';
        g.gender = 1;
        form.dispatchEvent(new Event('submit', { cancelable: true }));
        if (g.stage !== 'live' || g.name !== '露冻') throw new Error('Naming failed: ' + g.name);

        // Feed, bath, cook
        eat(g, Date.now(), 'tomato');
        eat(g, Date.now(), 'milk');
        g.pan = 'egg'; g.fry = Date.now() - 100;
        finishCooking(g, Date.now());
        if (g.pan !== 'fried') throw new Error('Cooking failed: ' + g.pan);
        g.bath = Date.now();

        // Write letter & complete nap for reply
        const wrote = writeNote(g, Date.now() - 60 * 60000, [[[120, 120], [160, 140]]]);
        if (!wrote) throw new Error('writeNote failed');
        startNap(g, Date.now() - 40 * 60000);
        const woke = wakeOnTime();
        if (!woke || g.letters.length < 1) throw new Error('Nap reply failed');

        await save(g);
        return { name: g.name, hue: g.hue, gender: g.gender, letters: g.letters.length, pan: g.pan };
      })()`);

      assert.equal(flow.name, '露冻');
      assert.equal(flow.letters, 1);

      // Clean close via window.close()
      await room.eval(`window.close()`).catch(() => {});
      await room.close();
      const code = await waitForExit(child);
      assert.equal(code, 0);

      // Reopen and verify persistence
      const { child: child2 } = launchApp(userData, port);
      const roomTarget2 = await waitForTarget(port, (t) => t.url.includes('room.html'));
      const room2 = new CdpClient(roomTarget2.webSocketDebuggerUrl);
      await room2.connect();
      await room2.waitEval(`typeof gameStarted !== 'undefined' && gameStarted === true`);
      const persisted = await room2.eval(`({ stage: g.stage, name: g.name, hue: g.hue, gender: g.gender, letters: g.letters.length, pan: g.pan })`);
      assert.equal(persisted.stage, 'live');
      assert.equal(persisted.name, '露冻');
      assert.equal(persisted.hue, flow.hue);
      assert.equal(persisted.letters, 1);

      // Test melting & generation advance
      const genRes = await room2.eval(`(async () => {
        spill(230, 270);
        if (g.stage !== 'gone') throw new Error('Melt failed');
        g.rinsing = true;
        g = newCup(g);
        await save(g);
        return { stage: g.stage, generation: g.generation };
      })()`);
      assert.equal(genRes.stage, 'start');
      assert.equal(genRes.generation, 1);

      await room2.eval(`window.close()`).catch(() => {});
      await room2.close();
      await waitForExit(child2);
      record('Core gameplay, Chinese naming, cooking, letter+nap, melt/next-gen, save reload', true);
    } catch (err) {
      console.error('TEST FAILED LOGS:\n', getLogs());
      throw err;
    } finally {
      try { child.kill(); } catch {}
      await safeCleanup(userData);
    }
  }

  // --- TEST 2: Desktop pet handoff, transparency, hit-test, 20 round trips, drag/double-click/long-press, rapid D, close pet ---
  {
    const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'oj-e2e-pet-'));
    fs.mkdirSync(path.join(userData, 'save'), { recursive: true });
    fs.writeFileSync(path.join(userData, 'save', 'room.json'), JSON.stringify(makeLiveSave()), 'utf8');
    const port = 9242;
    const { child, getLogs } = launchApp(userData, port);
    try {
      const roomTarget = await waitForTarget(port, (t) => t.url.includes('room.html'));
      const room = new CdpClient(roomTarget.webSocketDebuggerUrl);
      await room.connect();
      await room.waitEval(`typeof gameStarted !== 'undefined' && gameStarted === true`);

      // Verify hiding in fridge blocks travel, then place pet on rug so canTravel() is true
      const hiddenBlocked = await room.eval(`(() => {
        settle('fridge', true);
        const blocked = canTravel();
        settle('rug', true);
        return { blocked, ready: canTravel(), at: pet.at };
      })()`);
      assert.equal(hiddenBlocked.blocked, false, 'Hiding in fridge must block travel');
      assert.equal(hiddenBlocked.ready, true, 'Pet on rug must be able to travel');

      // Press D in room to send pet outside
      await room.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'd', code: 'KeyD', windowsVirtualKeyCode: 68 });
      await room.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'd', code: 'KeyD', windowsVirtualKeyCode: 68 });

      const petTarget = await waitForTarget(port, (t) => t.url.includes('pet.html'));
      const pet = new CdpClient(petTarget.webSocketDebuggerUrl);
      await pet.connect();

      // Wait for first paint + ready
      await room.eval(`new Promise(r => { const i = setInterval(() => { if (away === 'electron') { clearInterval(i); r(true); } }, 40); })`);

      // Verify transparent pixels in corners vs opaque pixels in center + hit-test silhouette
      const visualCheck = await pet.eval(`(() => {
        const c = document.getElementById('petCanvas');
        const gctx = c.getContext('2d');
        const corner = Array.from(gctx.getImageData(2, 2, 1, 1).data);
        const cornerBR = Array.from(gctx.getImageData(107, 107, 1, 1).data);
        const body = Array.from(gctx.getImageData(55, 68, 1, 1).data);
        return {
          bodyBg: getComputedStyle(document.body).backgroundColor,
          cornerAlpha: corner[3],
          cornerBRAlpha: cornerBR[3],
          bodyAlpha: body[3],
          hitCorner: isHitOnJelly(4, 4),
          hitCenter: isHitOnJelly(110, 136),
          hasFresh: typeof fresh !== 'undefined',
          hasSave: typeof save !== 'undefined',
          hasTickLife: typeof tickLife !== 'undefined',
          hasRequire: typeof require !== 'undefined'
        };
      })()`);
      assert.equal(visualCheck.cornerAlpha, 0, 'Top-left corner must be transparent');
      assert.equal(visualCheck.cornerBRAlpha, 0, 'Bottom-right corner must be transparent');
      assert.ok(visualCheck.bodyAlpha > 200, 'Jelly body must be opaque');
      assert.equal(visualCheck.hitCorner, false, 'Corner must pass through mouse');
      assert.equal(visualCheck.hitCenter, true, 'Jelly body must catch mouse');
      assert.equal(visualCheck.hasFresh, false, 'Pet page must not contain fresh()');
      assert.equal(visualCheck.hasSave, false, 'Pet page must not contain save()');
      assert.equal(visualCheck.hasTickLife, false, 'Pet page must not contain tickLife()');
      assert.equal(visualCheck.hasRequire, false, 'Pet page must be isolated');

      // Single click on pet MUST NOT recall
      await pet.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 110, y: 136 });
      await pet.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: 110, y: 136, button: 'left', clickCount: 1 });
      await pet.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: 110, y: 136, button: 'left', clickCount: 1 });
      await sleep(500);
      const stillAwayAfterSingle = await room.eval(`away`);
      assert.equal(stillAwayAfterSingle, 'electron', 'Single click must not recall');

      // Set both button and buttons during a CDP drag; an omitted button drops capture.
      // Drag on pet MUST NOT recall and MUST NOT increment room g.moves
      const movesBefore = await room.eval(`g.moves.length`);
      await pet.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: 110, y: 136, button: 'left', clickCount: 1 });
      await pet.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 130, y: 146, button: 'left', buttons: 1 });
      assert.equal(await pet.eval('isDragging'), true, 'Desktop drag must acquire the pointer');
      await pet.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: 130, y: 146, button: 'left', clickCount: 1 });
      await sleep(250);
      assert.equal(await room.eval(`away`), 'electron', 'Drag must not recall');
      assert.equal(await room.eval(`g.moves.length`), movesBefore, 'Desktop drag must not increment room moves');

      // Test >5s hold name tag reveal + 3s linger + end of hold does not trigger double-click
      const tagRes = await pet.eval(`(async () => {
        // Simulate pointerdown and advance hold start by 5.2s to verify exact reveal/linger state machine
        const c = document.getElementById('petCanvas');
        c.dispatchEvent(new PointerEvent('pointerdown', { button: 0, pointerId: 7, clientX: 110, clientY: 136, bubbles: true }));
        downAt = performance.now() - 5200;
        updateTag(performance.now());
        const shownWhileHeld = !document.getElementById('nameTag').hidden;
        c.dispatchEvent(new PointerEvent('pointerup', { button: 0, pointerId: 7, clientX: 110, clientY: 136, bubbles: true }));
        const lingerMs = badge ? Math.round(badge.end - performance.now()) : 0;
        const clickCleared = lastClickAt === 0;
        return { shownWhileHeld, lingerMs, clickCleared };
      })()`);
      assert.equal(tagRes.shownWhileHeld, true, 'Name tag must appear after >5s hold');
      assert.ok(tagRes.lingerMs >= 2500 && tagRes.lingerMs <= 3200, `Name tag must linger ~3s (got ${tagRes.lingerMs}ms)`);
      assert.equal(tagRes.clickCleared, true, 'Long-press release must not arm double-click');

      // Double-click on pet MUST recall
      await pet.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: 110, y: 136, button: 'left', clickCount: 1 });
      await pet.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: 110, y: 136, button: 'left', clickCount: 1 });
      await sleep(80);
      await pet.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: 110, y: 136, button: 'left', clickCount: 2 }).catch(() => {});
      await pet.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: 110, y: 136, button: 'left', clickCount: 2 }).catch(() => {});
      await pet.close();

      await waitForNoTarget(port, (t) => t.url.includes('pet.html'));
      await room.waitEval(`!away`);
      record('Transparent silhouette, click-through, single-click/drag/long-press/double-click', true);

      // Drag pet from room to blank outer area (travelZone) -> opens desktop pet; press D inside pet -> recalls!
      const petClientPos = await room.eval(`(() => {
        settle('rug', true);
        const r = canvas.getBoundingClientRect();
        const s = r.width / W;
        return {
          x: Math.round(r.left + (pet.x + 100) * s),
          y: Math.round(r.top + (pet.y + 8 - 14) * s)
        };
      })()`);
      await room.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: petClientPos.x, y: petClientPos.y, button: 'left', clickCount: 1 });
      await room.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: petClientPos.x - 20, y: petClientPos.y - 20, button: 'left', buttons: 1 });
      assert.equal(await room.eval("drag?.k === 'pet' && drag.moved"), true, 'Room lost the drag');
      await sleep(30);
      await room.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 12, y: 12, button: 'left', buttons: 1 });
      await sleep(30);
      await room.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: 12, y: 12, button: 'left', clickCount: 1 });

      const draggedPetTarget = await waitForTarget(port, (t) => t.url.includes('pet.html'));
      await room.waitEval(`away === 'electron'`);
      const draggedPet = new CdpClient(draggedPetTarget.webSocketDebuggerUrl);
      await draggedPet.connect();
      await draggedPet.waitEval(`readySent === true`);
      // Press D while pet window is focused -> recalls
      await draggedPet.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'd', code: 'KeyD', windowsVirtualKeyCode: 68 }).catch(() => {});
      await draggedPet.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'd', code: 'KeyD', windowsVirtualKeyCode: 68 }).catch(() => {});
      await draggedPet.close();
      await waitForNoTarget(port, (t) => t.url.includes('pet.html'));
      await room.waitEval(`!away`);

      // Verify D key is ignored during modal / key repeat / IME composing
      const dGuards = await room.eval(`(() => {
        show('calendar');
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'd', code: 'KeyD', bubbles: true }));
        const blockedByModal = !away && !pendingTrip;
        show('');
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'd', code: 'KeyD', repeat: true, bubbles: true }));
        const blockedByRepeat = !away && !pendingTrip;
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'd', code: 'KeyD', isComposing: true, bubbles: true }));
        const blockedByIme = !away && !pendingTrip;
        return { blockedByModal, blockedByRepeat, blockedByIme };
      })()`);
      assert.equal(dGuards.blockedByModal, true, 'D must not trigger while modal open');
      assert.equal(dGuards.blockedByRepeat, true, 'D must not trigger on key repeat');
      assert.equal(dGuards.blockedByIme, true, 'D must not trigger during IME composition');
      record('Drag-out from room, D-key recall from pet, and D-key input guards', true);

      // 20 consecutive round trips via D key
      for (let i = 0; i < 20; i++) {
        await room.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'd', code: 'KeyD', windowsVirtualKeyCode: 68 });
        await room.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'd', code: 'KeyD', windowsVirtualKeyCode: 68 });
        await room.eval(`new Promise((r, j) => { const s = Date.now(); const id = setInterval(() => { if (away === 'electron') { clearInterval(id); r(true); } else if (Date.now() - s > 6000) { clearInterval(id); j(new Error('open timeout at ' + ${i})); } }, 30); })`);
        const targetsOpen = await fetchTargets(port);
        assert.equal(targetsOpen.filter((t) => t.url.includes('pet.html')).length, 1, `Exactly 1 pet window on trip ${i + 1}`);

        await room.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'd', code: 'KeyD', windowsVirtualKeyCode: 68 });
        await room.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'd', code: 'KeyD', windowsVirtualKeyCode: 68 });
        await room.eval(`new Promise((r, j) => { const s = Date.now(); const id = setInterval(() => { if (!away && !pendingTrip) { clearInterval(id); r(true); } else if (Date.now() - s > 6000) { clearInterval(id); j(new Error('close timeout at ' + ${i})); } }, 30); })`);
        await waitForNoTarget(port, (t) => t.url.includes('pet.html'));
      }
      record('20 consecutive round trips (no duplicates or residual windows)', true);

      // Rapid double-D cancellation while opening
      await room.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'd', code: 'KeyD', windowsVirtualKeyCode: 68 });
      await room.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'd', code: 'KeyD', windowsVirtualKeyCode: 68 });
      await sleep(15);
      await room.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'd', code: 'KeyD', windowsVirtualKeyCode: 68 });
      await room.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'd', code: 'KeyD', windowsVirtualKeyCode: 68 });
      await sleep(600);
      assert.equal(await room.eval(`away`), null, 'Rapid D cancel must leave pet in room');
      assert.equal((await fetchTargets(port)).filter((t) => t.url.includes('pet.html')).length, 0, 'No orphan pet window after rapid cancel');
      record('Rapid consecutive D cancellation', true);

      // External pet window close safely returns pet to room
      await room.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'd', code: 'KeyD', windowsVirtualKeyCode: 68 });
      await room.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'd', code: 'KeyD', windowsVirtualKeyCode: 68 });
      const petT2 = await waitForTarget(port, (t) => t.url.includes('pet.html'));
      await room.eval(`new Promise(r => { const i = setInterval(() => { if (away === 'electron') { clearInterval(i); r(true); } }, 30); })`);
      const pet2 = new CdpClient(petT2.webSocketDebuggerUrl);
      await pet2.connect();
      await pet2.eval(`window.close()`).catch(() => {});
      await pet2.close();
      await waitForNoTarget(port, (t) => t.url.includes('pet.html'));
      await room.eval(`new Promise(r => { const i = setInterval(() => { if (!away) { clearInterval(i); r(true); } }, 30); })`);
      record('Closing pet window externally returns pet safely to room', true);

      // Pomodoro transition (25m work -> 5m break -> done single reward) while room hidden/minimized + pet active
      await room.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'd', code: 'KeyD', windowsVirtualKeyCode: 68 });
      await room.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'd', code: 'KeyD', windowsVirtualKeyCode: 68 });
      await room.eval(`new Promise(r => { const i = setInterval(() => { if (away === 'electron') { clearInterval(i); r(true); } }, 30); })`);
      const pomoRes = await room.eval(`(async () => {
        // Set study to 1 second before work->break transition
        g.study = { start: Date.now() - (FOCUS - 400), rest: false };
        scheduleBell();
        await new Promise(r => setTimeout(r, 1400));
        const inBreak = Boolean(g.study && g.study.rest === true);
        const extraBefore = Object.values(g.extra || {}).reduce((a, b) => a + b.length, 0);
        // Advance to 400ms before break->done
        g.study.start = Date.now() - (FOCUS + BREAK - 400);
        scheduleBell();
        await new Promise(r => setTimeout(r, 1500));
        const afterDone = g.study === null;
        const extraAfter = Object.values(g.extra || {}).reduce((a, b) => a + b.length, 0);
        // Trigger check() again to ensure reward is NEVER granted twice
        check();
        const extraAfterSecondCheck = Object.values(g.extra || {}).reduce((a, b) => a + b.length, 0);
        return { inBreak, afterDone, gained: extraAfter - extraBefore, gained2: extraAfterSecondCheck - extraAfter };
      })()`);
      assert.equal(pomoRes.inBreak, true, 'Pomodoro must enter break phase');
      assert.equal(pomoRes.afterDone, true, 'Pomodoro must complete');
      assert.equal(pomoRes.gained, 5, 'Pomodoro must grant 5-shelf refill once');
      assert.equal(pomoRes.gained2, 0, 'Pomodoro must never grant duplicate reward');
      record('Pomodoro 25m->5m->done single reward while pet away', true);

      // Melting while pet is away on desktop closes pet window and keeps gone state in room
      await room.eval(`(() => { g.meal = Date.now() - 4 * DAY; })()`);
      await waitForNoTarget(port, (t) => t.url.includes('pet.html'), 6000);
      const meltState = await room.eval(`({ stage: g.stage, away })`);
      assert.equal(meltState.stage, 'gone');
      assert.equal(meltState.away, null);
      record('Melting while away closes desktop pet and preserves gone state', true);

      // Single-instance check: launching second instance exits immediately
      const { child: second } = launchApp(userData, port + 50);
      const secondCode = await waitForExit(second, 25000);
      assert.equal(secondCode, 0, 'Second instance must exit cleanly');
      record('Single instance lock activates original and exits duplicate', true);

      await room.eval(`window.close()`).catch(() => {});
      await room.close();
      await waitForExit(child);
    } catch (err) {
      console.error('TEST FAILED LOGS:\n', getLogs());
      throw err;
    } finally {
      try { child.kill(); } catch {}
      await safeCleanup(userData);
    }
  }

  // --- TEST 3: Open failure preserves position & sleep state, allows retry ---
  {
    const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'oj-e2e-fail-'));
    fs.mkdirSync(path.join(userData, 'save'), { recursive: true });
    fs.writeFileSync(path.join(userData, 'save', 'room.json'), JSON.stringify(makeLiveSave({
      napUntil: Date.now() + 20 * 60000
    })), 'utf8');
    const port = 9243;
    const { child } = launchApp(userData, port, ['--simulate-pet-open-fail-once']);
    try {
      const roomTarget = await waitForTarget(port, (t) => t.url.includes('room.html'));
      const room = new CdpClient(roomTarget.webSocketDebuggerUrl);
      await room.connect();
      await room.waitEval(`typeof gameStarted !== 'undefined' && gameStarted === true`);

      const before = await room.eval(`({ x: pet.x, y: pet.y, at: pet.at, napUntil: g.napUntil })`);
      assert.equal(before.at, 'sleep');

      // First D press fails cleanly
      await room.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'd', code: 'KeyD', windowsVirtualKeyCode: 68 });
      await room.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'd', code: 'KeyD', windowsVirtualKeyCode: 68 });
      await sleep(300);

      const afterFail = await room.eval(`({ x: pet.x, y: pet.y, at: pet.at, napUntil: g.napUntil, away, hasFailureIcon: room.deskFailedUntil > t })`);
      assert.equal(afterFail.away, null);
      assert.equal(afterFail.at, 'sleep', 'Sleep state must be preserved on open failure');
      assert.equal(afterFail.x, before.x, 'Position X must be preserved on open failure');
      assert.equal(afterFail.y, before.y, 'Position Y must be preserved on open failure');
      assert.equal(afterFail.napUntil, before.napUntil, 'Nap deadline must be preserved');
      assert.equal(afterFail.hasFailureIcon, true, 'The failed trip should show a small window icon');

      // Second D press retries and succeeds!
      await room.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'd', code: 'KeyD', windowsVirtualKeyCode: 68 });
      await room.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'd', code: 'KeyD', windowsVirtualKeyCode: 68 });
      await waitForTarget(port, (t) => t.url.includes('pet.html'));
      await room.eval(`new Promise(r => { const i = setInterval(() => { if (away === 'electron') { clearInterval(i); r(true); } }, 40); })`);
      record('Open failure preserves position & sleep state and allows retry', true);

      await room.eval(`window.close()`).catch(() => {});
      await room.close();
      await waitForExit(child);
    } catch (err) {
      console.error('TEST FAILED LOGS:\n', getLogs());
      throw err;
    } finally {
      try { child.kill(); } catch {}
      await safeCleanup(userData);
    }
  }

  // --- TEST 4: Corrupt save shows visible recovery UI, does NOT overwrite, and recovers from backup ---
  {
    const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'oj-e2e-corrupt-'));
    const saveDir = path.join(userData, 'save');
    fs.mkdirSync(saveDir, { recursive: true });
    fs.writeFileSync(path.join(saveDir, 'room.json'), '{not valid json!!!', 'utf8');
    fs.writeFileSync(path.join(saveDir, 'room.json.bak'), JSON.stringify(makeLiveSave({ name: '备冻', hue: 5 })), 'utf8');
    const port = 9244;
    const { child, getLogs } = launchApp(userData, port);
    try {
      const roomTarget = await waitForTarget(port, (t) => t.url.includes('room.html'));
      const room = new CdpClient(roomTarget.webSocketDebuggerUrl);
      await room.connect();
      await room.waitEval(`Boolean(document.getElementById('saveRecovery') && !document.getElementById('saveRecovery').hidden)`);

      // Verify corrupt file was NOT overwritten
      assert.equal(fs.readFileSync(path.join(saveDir, 'room.json'), 'utf8'), '{not valid json!!!');
      const ui = await room.eval(`({
        started: gameStarted,
        locked: saveLocked,
        hasRecoverBtn: !document.getElementById('btnRecoverBackup').hidden
      })`);
      assert.equal(ui.started, false);
      assert.equal(ui.locked, true);
      assert.equal(ui.hasRecoverBtn, true);

      // Click recover backup
      await room.eval(`document.getElementById('btnRecoverBackup').click()`);
      await room.eval(`new Promise(r => { const i = setInterval(() => { if (gameStarted) { clearInterval(i); r(true); } }, 40); })`);
      const recovered = await room.eval(`({ name: g.name, hue: g.hue })`);
      assert.equal(recovered.name, '备冻');
      assert.equal(recovered.hue, 5);
      record('Corrupt save protection & backup recovery UI', true);

      await room.eval(`window.close()`).catch(() => {});
      await room.close();
      await waitForExit(child);
    } catch (err) {
      console.error('TEST FAILED LOGS:\n', getLogs());
      throw err;
    } finally {
      try { child.kill(); } catch {}
      await safeCleanup(userData);
    }
  }

  console.log(`\nALL ${results.length} E2E SCENARIOS PASSED!`);
}

runTests().catch((err) => {
  console.error('E2E FAILED:', err);
  process.exit(1);
});

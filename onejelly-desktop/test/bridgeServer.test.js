'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { parseBridgeConfig, createBridgeServer } = require('../src/main/bridgeServer');

test('parseBridgeConfig is disabled by default and parses flags/env cleanly', () => {
  const def = parseBridgeConfig(['OneJelly.exe'], {});
  assert.equal(def.enabled, false);
  assert.equal(def.port, 18765);
  assert.equal(def.token, '');

  const byFlag = parseBridgeConfig(['OneJelly.exe', '--mcp-bridge', '--mcp-port=19999', '--mcp-token=abc'], {});
  assert.equal(byFlag.enabled, true);
  assert.equal(byFlag.port, 19999);
  assert.equal(byFlag.token, 'abc');

  const byEnv = parseBridgeConfig(['OneJelly.exe'], { ONEJELLY_MCP_BRIDGE: '1', ONEJELLY_MCP_PORT: '18888' });
  assert.equal(byEnv.enabled, true);
  assert.equal(byEnv.port, 18888);
});

test('bridgeServer enforces Bearer auth, blocks cross-origin, dispatches state/letters/actions, and cleans up discovery file', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'onejelly-bridge-test-'));
  const discoveryPath = path.join(tmpDir, 'bridge.json');
  const dispatched = [];

  const bridge = createBridgeServer({
    port: 0,
    discoveryPath,
    appVersion: '2.12.7',
    dispatchToRoom: async (req) => {
      dispatched.push(req);
      if (req.type === 'state.get') return { ok: true, state: { stage: 'live', name: '青冻', hue: 12 } };
      if (req.type === 'letters.get') return { ok: true, letters: { unreadCount: 1, availableReply: '先去见一面吧。' } };
      if (req.type === 'action.run') return { ok: true, action: req.action, params: req.params };
      return { ok: false, error: 'unknown' };
    }
  });

  try {
    const { port, token } = await bridge.start();
    assert.ok(port > 0);
    assert.ok(token.length === 64);

    // Discovery file created
    const disc = JSON.parse(fs.readFileSync(discoveryPath, 'utf8'));
    assert.equal(disc.port, port);
    assert.equal(disc.token, token);

    const base = `http://127.0.0.1:${port}`;

    // Health check works without auth
    const health = await (await fetch(`${base}/health`)).json();
    assert.equal(health.ok, true);
    assert.equal(health.version, '2.12.7');

    // Missing auth returns 401
    const unauth = await fetch(`${base}/v1/state`);
    assert.equal(unauth.status, 401);

    // Cross-origin request returns 403
    const cors = await fetch(`${base}/v1/state`, {
      headers: { Authorization: `Bearer ${token}`, Origin: 'https://evil.example' }
    });
    assert.equal(cors.status, 403);

    // Authenticated capabilities, state, letters, and action succeed
    const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
    const caps = await (await fetch(`${base}/v1/capabilities`, { headers })).json();
    assert.equal(caps.ok, true);
    assert.ok(caps.actions.some((a) => a.name === 'pet.feed'));
    assert.ok(caps.actions.some((a) => a.name === 'letter.write'));

    const st = await (await fetch(`${base}/v1/state`, { headers })).json();
    assert.equal(st.state.name, '青冻');
    assert.equal(st.state.hue, 12);

    const lt = await (await fetch(`${base}/v1/letters`, { headers })).json();
    assert.equal(lt.letters.unreadCount, 1);

    const act = await (await fetch(`${base}/v1/action`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ action: 'pet.feed', params: { item: 'tomato' } })
    })).json();
    assert.equal(act.ok, true);
    assert.equal(act.action, 'pet.feed');
    assert.equal(act.params.item, 'tomato');

    // Unsupported action rejected with 400
    const badAct = await fetch(`${base}/v1/action`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ action: 'exec.shell' })
    });
    assert.equal(badAct.status, 400);
    assert.equal(dispatched.length, 3);
  } finally {
    await bridge.stop();
    assert.equal(fs.existsSync(discoveryPath), false, 'Discovery file must be removed on stop');
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('shutdown finishes while a client is still writing its request', { timeout: 3000 }, async () => {
  const bridge = createBridgeServer({ port: 0, dispatchToRoom: async () => ({ ok: true }) });
  const { port, token } = await bridge.start();
  const req = require('node:http').request({
    host: '127.0.0.1', port, method: 'POST', path: '/v1/action',
    headers: { Authorization: 'Bearer ' + token }
  });
  req.on('error', () => {}); // Connection shutdown is intentional.
  try {
    await new Promise((resolve, reject) => req.write('{', err => err ? reject(err) : resolve()));
    await bridge.stop();
    assert.equal(bridge.getPort(), 0);
  } finally {
    req.destroy();
    await bridge.stop();
  }
});

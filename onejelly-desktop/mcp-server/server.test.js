'use strict';

const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs/promises');
const http = require('node:http');
const { once } = require('node:events');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { Client } = require('@modelcontextprotocol/sdk/client/index.js');
const { StdioClientTransport } = require('@modelcontextprotocol/sdk/client/stdio.js');
const { createBridgeServer, CAPABILITIES } = require('../src/main/bridgeServer');
const { bridgeLocation } = require('./bridgeLocation');

test('macOS and Windows discover only the current profile and pass no credentials to clients', () => {
  const HOME = '/Users/小冻 One';
  const APPDATA = 'C:\\Users\\小冻 One\\AppData\\Roaming';
  const env = { HOME, APPDATA, ONEJELLY_MCP_TOKEN: 'never-export' };
  assert.deepEqual(bridgeLocation('darwin', env), {
    env: { HOME }, file: HOME + '/Library/Application Support/OneJelly/bridge.json'
  });
  assert.deepEqual(bridgeLocation('win32', env), {
    env: { APPDATA }, file: APPDATA + '\\OneJelly\\bridge.json'
  });
  assert.throws(() => bridgeLocation('darwin', { APPDATA }), /HOME/);
  assert.throws(() => bridgeLocation('darwin', { HOME: 'relative' }), /HOME/);
  assert.throws(() => bridgeLocation('win32', { HOME }), /APPDATA/);
});

async function setup(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), '小冻 MCP-'));
  const mac = process.platform === 'darwin';
  const appData = mac ? path.join(root, 'Library', 'Application Support') : root;
  const discoveryPath = path.join(appData, 'OneJelly', 'bridge.json');
  const client = new Client({ name: 'onejelly-test', version: '1.0.0' });
  const requests = [];
  let bridge;
  t.after(async () => {
    await client.close();
    await bridge?.stop();
    await fs.rm(root, { recursive: true, force: true });
  });
  const config = JSON.parse(execFileSync(process.execPath, [require.resolve('./config')], {
    cwd: root, env: { ...process.env, HOME: root, APPDATA: root }, encoding: 'utf8'
  }));
  const entry = config.mcpServers.onejelly;
  assert.deepEqual(entry.env, mac ? { HOME: root } : { APPDATA: root });
  assert.ok(path.isAbsolute(entry.command) && path.isAbsolute(entry.args[0]));
  await client.connect(new StdioClientTransport({ ...entry, cwd: root }));
  async function start() {
    await bridge?.stop();
    bridge = createBridgeServer({
      port: 0,
      discoveryPath,
      dispatchToRoom: async request => {
        requests.push(request);
        if (request.type === 'state.get') return { ok: true, state: { name: '小冻' } };
        if (request.type === 'letters.get') return { ok: true, letters: { unreadCount: 0 } };
        if (request.action === 'letter.readNext') return { ok: false, error: 'no-available-reply' };
        return { ok: true };
      }
    });
    return bridge.start();
  }
  const call = (name, args) => client.callTool({ name: 'onejelly_' + name, arguments: args });
  return { client, call, start, requests, discoveryPath };
}

test('stdio handshake and discovery work before launch; queries reconnect after a restart', async t => {
  const { client, call, start, requests } = await setup(t);
  assert.equal(client.getServerVersion().name, 'onejelly-mcp-server');
  const { tools } = await client.listTools();
  assert.equal(tools.length, CAPABILITIES.actions.length + 2);
  assert.deepEqual(tools.filter(x => x.annotations.readOnlyHint).map(x => x.name).sort(),
    ['onejelly_letters', 'onejelly_state']);
  assert.equal((await call('state')).structuredContent.error, 'bridge-unavailable');
  const first = await start();
  const state = await call('state');
  assert.equal(JSON.parse(state.content[0].text).state.name, '小冻');
  assert.equal(JSON.stringify(state).includes(first.token), false);
  const next = await start();
  assert.notEqual(first.token, next.token);
  assert.equal((await call('letters')).structuredContent.letters.unreadCount, 0);
  assert.deepEqual(requests, [{ type: 'state.get' }, { type: 'letters.get' }]);
});

test('each tool dispatches one matching action and preserves game errors', async t => {
  const { call, start, requests } = await setup(t);
  await start();
  const samples = {
    'pet.feed': { item: 'tomato' },
    'pet.activity': { kind: 'read' },
    'pet.bath': { start: false },
    'room.setLamp': { on: false },
    'room.setMusic': { on: true },
    'room.setBlind': { closed: true },
    'letter.write': { text: '早上好' }
  };
  for (const { name } of CAPABILITIES.actions) {
    const tool = name.replace('.', '_').replace(/[A-Z]/g, c => '_' + c.toLowerCase());
    const params = samples[name] || {};
    const result = await call(tool, params);
    assert.equal(result.isError, name === 'letter.readNext', name);
    if (result.isError) assert.equal(result.structuredContent.error, 'no-available-reply');
    assert.deepEqual(requests.splice(0), [{ type: 'action.run', action: name, params }]);
  }
});

test('invalid or additional parameters never reach the game', async t => {
  const { call, start, requests } = await setup(t);
  await start();
  for (const [tool, params] of [
    ['state', { port: 0 }], ['pet_feed', {}], ['pet_feed', { item: 'unknown' }],
    ['pet_activity', { kind: 'unknown' }], ['room_set_lamp', { on: 'false' }],
    ['letter_write', { text: 'a'.repeat(201) }], ['desk_open', { action: 'pet.wake' }]
  ]) {
    assert.equal((await call(tool, params)).isError, true, tool);
  }
  assert.deepEqual(requests, []);
});

test('rejects incorrect discovery settings, authentication failure and redirects', async t => {
  const { call, start, requests, discoveryPath } = await setup(t);
  const { port, token } = await start();
  const config = { protocol: CAPABILITIES.protocol, port, token, host: '127.0.0.1' };
  const check = async (overrides, error) => {
    await fs.writeFile(discoveryPath, JSON.stringify({ ...config, ...overrides }));
    const result = await call('state');
    assert.equal(result.isError, true);
    assert.equal(result.structuredContent.error, error);
    assert.equal(JSON.stringify(result).includes(token), false);
  };
  await check({ host: 'example.invalid' }, 'bridge-unavailable');
  await check({ protocol: 'unknown' }, 'bridge-unavailable');
  await check({ port: 0 }, 'bridge-unavailable');
  await check({ token: 'wrong' }, 'unauthorized');
  let visits = 0;
  const redirect = http.createServer((req, res) => {
    visits++;
    res.writeHead(302, { Location: '/other' }).end();
  });
  redirect.listen(0, '127.0.0.1');
  t.after(() => redirect.close());
  await once(redirect, 'listening');
  await check({ port: redirect.address().port }, 'unexpected-bridge-response');
  assert.equal(visits, 1);
  assert.deepEqual(requests, []);
});

'use strict';

// Optional packaged-app test. Keep npm test independent of Electron and a display.
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { once } = require('node:events');
const { Client } = require('@modelcontextprotocol/sdk/client/index.js');
const { StdioClientTransport } = require('@modelcontextprotocol/sdk/client/stdio.js');

async function debugPort() {
  const server = net.createServer().listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address();
  await new Promise(resolve => server.close(resolve));
  return port;
}

async function run() {
  assert.ok(process.argv[2], 'Pass the path to OneJelly.app or OneJelly.exe');
  const { targetExe, isPackagedExe, launchApp, waitForTarget, CdpClient, waitForExit, safeCleanup } =
    require('../test/electronDriver');
  assert.ok(isPackagedExe && fs.statSync(targetExe).isFile(), 'Expected the packaged OneJelly executable');
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'OneJelly MCP-'));
  const mac = process.platform === 'darwin';
  const appData = mac ? path.join(home, 'Library', 'Application Support') : home;
  const profile = path.join(appData, 'OneJelly');
  const discovery = path.join(profile, 'bridge.json');
  const client = new Client({ name: 'onejelly-desktop-test', version: '1.0.0' });
  const call = async (name, args = {}) =>
    (await client.callTool({ name: 'onejelly_' + name, arguments: args })).structuredContent;

  try {
    fs.mkdirSync(profile, { recursive: true });
    const config = JSON.parse(execFileSync(process.execPath, [require.resolve('./config')], {
      cwd: home, env: { ...process.env, HOME: home, APPDATA: home }, encoding: 'utf8'
    }));
    const entry = config.mcpServers.onejelly;
    assert.deepEqual(entry.env, mac ? { HOME: home } : { APPDATA: home });
    await client.connect(new StdioClientTransport({ ...entry, cwd: home }));

    for (const enabled of [false, true]) {
      const port = await debugPort();
      const args = ['--mute-audio'];
      if (!mac) args.push('--disable-system-audio');
      if (enabled) args.push('--mcp-bridge', '--mcp-port=0');
      const { child } = launchApp(profile, port, args);
      let room;
      try {
        const target = await waitForTarget(port, t => t.url.includes('room.html'), 30000);
        room = new CdpClient(target.webSocketDebuggerUrl);
        await room.connect();
        await room.waitEval("typeof gameStarted !== 'undefined' && gameStarted");
        assert.equal(fs.existsSync(discovery), enabled);
        const result = await call('state');
        if (!enabled) {
          assert.equal(result.error, 'bridge-unavailable');
          console.log('PASS packaged app starts with MCP disabled');
        } else {
          assert.equal(result.ok, true);
          assert.equal(result.state.stage, 'start');
          const on = !result.state.room.lamp;
          assert.equal((await call('room_set_lamp', { on })).ok, true);
          assert.equal(await room.eval('g.lamp'), on);
          assert.equal((await call('state')).state.room.lamp, on);
          console.log('PASS stdio discovery, state query and lamp control in packaged app');
        }
      } finally {
        if (room) {
          await room.eval('window.close()').catch(() => {});
          await room.close();
          assert.equal(await waitForExit(child), 0);
        } else if (child.exitCode === null && child.signalCode === null) {
          child.kill();
        }
      }
      assert.equal(fs.existsSync(discovery), false);
      assert.equal((await call('state')).error, 'bridge-unavailable');
    }
    console.log('PASS bridge removed after graceful shutdown');
  } finally {
    await client.close();
    await safeCleanup(home);
  }
}

run().catch(error => {
  console.error(error);
  process.exitCode = 1;
});

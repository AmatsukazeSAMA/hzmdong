'use strict';

const { spawn } = require('node:child_process');
const fs = require('node:fs');
const net = require('node:net');
const { once } = require('node:events');
const path = require('node:path');

const APP_ROOT = path.resolve(__dirname, '..');
// Electron now installs the development binary on first use.
const suppliedPath = process.argv[2] && process.argv[2] !== '--source' ? path.resolve(process.argv[2]) : undefined;
const targetExe = suppliedPath?.endsWith('.app')
  ? path.join(suppliedPath, 'Contents', 'MacOS', 'OneJelly')
  : suppliedPath || require('electron');
const isPackagedExe = !/^electron(?:\.exe)?$/i.test(path.basename(targetExe));

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// Each independent test profile uses its own loopback debugging port.
async function debugPort() {
  const server = net.createServer().listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address();
  await new Promise(resolve => server.close(resolve));
  return port;
}

async function fetchTargets(port) {
  const res = await fetch(`http://127.0.0.1:${port}/json/list`, { signal: AbortSignal.timeout(2500) });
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
      // A lost connection is not proof that the panel has closed.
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
      const timeout = setTimeout(() => {
        this.ws.close();
        reject(new Error('Timed out connecting to CDP'));
      }, 10000);
      this.ws.addEventListener('open', () => { clearTimeout(timeout); resolve(); }, { once: true });
      this.ws.addEventListener('error', () => { clearTimeout(timeout); reject(new Error('CDP connection failed')); }, { once: true });
    });
    this.ws.addEventListener('close', () => {
      for (const { reject, timer } of this.pending.values()) {
        clearTimeout(timer);
        reject(new Error('CDP WebSocket closed'));
      }
      this.pending.clear();
    });
    this.ws.addEventListener('message', (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject, timer } = this.pending.get(msg.id);
        clearTimeout(timer);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(msg.error.message || JSON.stringify(msg.error)));
        else resolve(msg.result);
      }
    });
  }

  send(method, params = {}) {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error('Timed out waiting for CDP ' + method));
      }, 20000);
      this.pending.set(id, { resolve, reject, timer });
      try {
        this.ws.send(JSON.stringify({ id, method, params }));
      } catch (error) {
        clearTimeout(timer);
        this.pending.delete(id);
        reject(error);
      }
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
    for (;;) {
      try {
        const v = await this.eval(expression);
        if (v) return v;
      } catch (err) {
        if (!/Execution context was destroyed|Cannot find context/i.test(err.message)) throw err;
      }
      if (Date.now() >= deadline) break;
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
  // Use isolated test profiles without capturing actual system audio. The
  // desktop suite and native test vectors exercise the listener separately.
  args.push('--disable-system-audio');
  args.push(`--user-data-dir=${userDataDir}`, `--remote-debugging-port=${port}`, ...extraArgs);
  const env = { ...process.env };
  delete env.ONEJELLY_MCP_BRIDGE;
  delete env.ONEJELLY_MCP_PORT;
  delete env.ONEJELLY_MCP_TOKEN;
  const child = spawn(targetExe, args, {
    env,
    cwd: isPackagedExe ? path.dirname(targetExe) : APP_ROOT,
    stdio: ['ignore', 'pipe', 'pipe']
  });
  let logs = '';
  child.once('error', error => { logs += error.message; });
  child.stdout.on('data', (d) => { logs += d.toString(); });
  child.stderr.on('data', (d) => { logs += d.toString(); });
  return { child, getLogs: () => logs };
}

async function waitForExit(child, timeoutMs = 25000) {
  if (child.exitCode !== null || child.signalCode !== null) return child.exitCode;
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

module.exports = {
  targetExe, isPackagedExe, sleep, debugPort, fetchTargets, waitForTarget, waitForNoTarget,
  CdpClient, launchApp, waitForExit, safeCleanup
};

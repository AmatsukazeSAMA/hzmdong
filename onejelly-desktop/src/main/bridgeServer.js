'use strict';

const http = require('node:http');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const DEFAULT_BRIDGE_PORT = 18765;
const MAX_BODY_BYTES = 32 * 1024;
const ALLOWED_ACTIONS = new Set([
  'desk.open',
  'desk.recall',
  'pet.pat',
  'pet.feed',
  'pet.bath',
  'pet.nap',
  'pet.wake',
  'pet.activity',
  'pomodoro.toggle',
  'pomodoro.start',
  'pomodoro.stop',
  'room.setLamp',
  'room.setMusic',
  'room.setBlind',
  'room.nextPicture',
  'letter.write',
  'letter.readNext'
]);

const CAPABILITIES = Object.freeze({
  protocol: 'onejelly-mcp-bridge/v1',
  endpoints: {
    health: 'GET /health',
    capabilities: 'GET /v1/capabilities',
    state: 'GET /v1/state',
    letters: 'GET /v1/letters',
    action: 'POST /v1/action'
  },
  actions: [
    { name: 'desk.open', group: 'interaction', description: 'Send pet out to the transparent desktop window if eligible', params: {} },
    { name: 'desk.recall', group: 'interaction', description: 'Recall pet back into the room', params: {} },
    { name: 'pet.pat', group: 'interaction', description: 'Pat/talk to the pet in the room', params: {} },
    { name: 'pomodoro.toggle', group: 'interaction', description: 'Toggle the 25m/5m Pomodoro timer', params: {} },
    { name: 'pomodoro.start', group: 'interaction', description: 'Start the Pomodoro timer if not running', params: {} },
    { name: 'pomodoro.stop', group: 'interaction', description: 'Stop the Pomodoro timer if running', params: {} },
    { name: 'room.setLamp', group: 'interaction', description: 'Turn desk lamp on or off', params: { on: 'boolean' } },
    { name: 'room.setMusic', group: 'interaction', description: 'Turn background music on or off', params: { on: 'boolean' } },
    { name: 'room.setBlind', group: 'interaction', description: 'Open or close window blinds', params: { closed: 'boolean' } },
    { name: 'room.nextPicture', group: 'interaction', description: 'Cycle wall picture artwork', params: {} },
    { name: 'pet.feed', group: 'care', description: 'Feed the pet a food or drink item', params: { item: 'string (tomato|carrot|squash|toast|apple|pear|milk|juice|water|egg|fried|...)' } },
    { name: 'pet.bath', group: 'care', description: 'Toggle or set shower/bath state', params: { start: 'boolean (optional)' } },
    { name: 'pet.nap', group: 'care', description: 'Tuck the pet in for a real-time nap', params: {} },
    { name: 'pet.wake', group: 'care', description: 'Wake the pet up', params: {} },
    { name: 'pet.activity', group: 'care', description: 'Start a room activity (read, toy, draw)', params: { kind: 'read|toy|draw' } },
    { name: 'letter.write', group: 'letters', description: 'Send todays daily note into the reply queue', params: { text: 'string (optional seed text)' } },
    { name: 'letter.readNext', group: 'letters', description: 'Read and consume the next available reply letter', params: {} }
  ]
});

function parseBridgeConfig(argv = process.argv, env = process.env) {
  let enabled = env.ONEJELLY_MCP_BRIDGE === '1' || env.ONEJELLY_MCP_BRIDGE === 'true';
  let port = Number.parseInt(env.ONEJELLY_MCP_PORT || '', 10);
  let token = typeof env.ONEJELLY_MCP_TOKEN === 'string' && env.ONEJELLY_MCP_TOKEN.trim()
    ? env.ONEJELLY_MCP_TOKEN.trim()
    : '';

  for (const arg of argv) {
    if (arg === '--mcp-bridge') {
      enabled = true;
    } else if (arg.startsWith('--mcp-port=')) {
      enabled = true;
      port = Number.parseInt(arg.slice('--mcp-port='.length), 10);
    } else if (arg.startsWith('--mcp-token=')) {
      enabled = true;
      token = arg.slice('--mcp-token='.length).trim();
    }
  }

  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    port = DEFAULT_BRIDGE_PORT;
  }

  return { enabled, port, token };
}

function sendJson(res, statusCode, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff'
  });
  res.end(body);
}

function isAllowedHost(hostHeader) {
  if (!hostHeader || typeof hostHeader !== 'string') return false;
  const host = hostHeader.toLowerCase().replace(/:\d+$/, '');
  return host === '127.0.0.1' || host === 'localhost';
}

function timingSafeTokenMatch(expected, actual) {
  if (typeof actual !== 'string' || !expected) return false;
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(actual, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        reject(Object.assign(new Error('Payload too large'), { statusCode: 413 }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (!chunks.length) {
        resolve({});
        return;
      }
      try {
        const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          reject(Object.assign(new Error('JSON body must be an object'), { statusCode: 400 }));
          return;
        }
        resolve(parsed);
      } catch {
        reject(Object.assign(new Error('Invalid JSON body'), { statusCode: 400 }));
      }
    });
    req.on('error', (err) => reject(err));
  });
}

function createBridgeServer({
  port = DEFAULT_BRIDGE_PORT,
  token = '',
  discoveryPath = '',
  appVersion = '2.12.8',
  dispatchToRoom
}) {
  if (typeof dispatchToRoom !== 'function') {
    throw new Error('dispatchToRoom callback is required');
  }

  const authToken = token || crypto.randomBytes(32).toString('hex');
  let server = null;
  let boundPort = 0;

  async function handleRequest(req, res) {
    if (!isAllowedHost(req.headers.host)) {
      sendJson(res, 403, { ok: false, error: 'forbidden-host' });
      return;
    }
    if (req.headers.origin) {
      sendJson(res, 403, { ok: false, error: 'cross-origin-forbidden' });
      return;
    }

    const url = new URL(req.url || '/', 'http://127.0.0.1');
    const method = (req.method || 'GET').toUpperCase();

    if (method === 'GET' && url.pathname === '/health') {
      sendJson(res, 200, { ok: true, app: 'OneJelly', version: appVersion, protocol: CAPABILITIES.protocol });
      return;
    }

    const authHeader = req.headers.authorization || '';
    const bearer = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    if (!timingSafeTokenMatch(authToken, bearer)) {
      sendJson(res, 401, { ok: false, error: 'unauthorized' });
      return;
    }

    if (method === 'GET' && url.pathname === '/v1/capabilities') {
      sendJson(res, 200, { ok: true, version: appVersion, ...CAPABILITIES });
      return;
    }

    if (method === 'GET' && url.pathname === '/v1/state') {
      try {
        const result = await dispatchToRoom({ type: 'state.get' });
        sendJson(res, result?.ok ? 200 : 503, result || { ok: false, error: 'room-unavailable' });
      } catch (err) {
        sendJson(res, 503, { ok: false, error: err?.message || 'dispatch-failed' });
      }
      return;
    }

    if (method === 'GET' && url.pathname === '/v1/letters') {
      try {
        const result = await dispatchToRoom({ type: 'letters.get' });
        sendJson(res, result?.ok ? 200 : 503, result || { ok: false, error: 'room-unavailable' });
      } catch (err) {
        sendJson(res, 503, { ok: false, error: err?.message || 'dispatch-failed' });
      }
      return;
    }

    if (method === 'POST' && url.pathname === '/v1/action') {
      let body;
      try {
        body = await readJsonBody(req);
      } catch (err) {
        sendJson(res, err.statusCode || 400, { ok: false, error: err.message });
        return;
      }

      const action = typeof body.action === 'string' ? body.action.trim() : '';
      if (!ALLOWED_ACTIONS.has(action)) {
        sendJson(res, 400, { ok: false, error: 'unsupported-action', allowed: Array.from(ALLOWED_ACTIONS) });
        return;
      }

      const params = body.params && typeof body.params === 'object' && !Array.isArray(body.params)
        ? body.params
        : {};

      try {
        const result = await dispatchToRoom({ type: 'action.run', action, params });
        sendJson(res, result?.ok ? 200 : 400, result || { ok: false, error: 'action-failed' });
      } catch (err) {
        sendJson(res, 503, { ok: false, error: err?.message || 'dispatch-failed' });
      }
      return;
    }

    sendJson(res, 404, { ok: false, error: 'not-found' });
  }

  async function start() {
    if (server) return { port: boundPort, token: authToken };
    server = http.createServer((req, res) => {
      void handleRequest(req, res);
    });

    await new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(port, '127.0.0.1', () => {
        server.removeListener('error', reject);
        resolve();
      });
    });

    const addr = server.address();
    boundPort = typeof addr === 'object' && addr ? addr.port : port;

    if (discoveryPath) {
      try {
        await fs.promises.mkdir(path.dirname(discoveryPath), { recursive: true });
        await fs.promises.writeFile(
          discoveryPath,
          JSON.stringify({
            protocol: CAPABILITIES.protocol,
            host: '127.0.0.1',
            port: boundPort,
            token: authToken,
            pid: process.pid,
            version: appVersion
          }, null, 2),
          { encoding: 'utf8', mode: 0o600 }
        );
      } catch {
        // Non-fatal if discovery file cannot be written.
      }
    }

    return { port: boundPort, token: authToken };
  }

  async function stop() {
    if (discoveryPath) {
      try {
        await fs.promises.unlink(discoveryPath);
      } catch {
        // Ignore if already removed.
      }
    }
    if (!server) return;
    const srv = server;
    server = null;
    boundPort = 0;
    await new Promise((resolve) => {
      srv.close(() => resolve());
      // A client still sending a request body must not keep the tray process alive.
      srv.closeAllConnections();
    });
  }

  return {
    start,
    stop,
    getPort: () => boundPort,
    getToken: () => authToken
  };
}

module.exports = {
  DEFAULT_BRIDGE_PORT,
  ALLOWED_ACTIONS,
  CAPABILITIES,
  parseBridgeConfig,
  createBridgeServer
};

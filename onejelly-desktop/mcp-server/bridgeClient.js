'use strict';

const fs = require('node:fs/promises');
const http = require('node:http');
const path = require('node:path');
const { z } = require('zod');
const { CAPABILITIES } = require('../src/main/bridgeServer');

const discovery = z.object({
  protocol: z.literal(CAPABILITIES.protocol),
  host: z.literal('127.0.0.1'),
  port: z.number().int().min(1).max(65535),
  token: z.string().regex(/^[!-~]+$/).max(4096)
});

async function callBridge(endpoint, payload, signal) {
  // The port and token can change whenever the desktop app restarts.
  let config;
  try {
    const file = path.join(process.env.APPDATA, 'OneJelly', 'bridge.json');
    config = discovery.parse(JSON.parse(await fs.readFile(file, 'utf8')));
  } catch {
    return { ok: false, error: 'bridge-unavailable', hint: '请先退出桌宠，再用 --mcp-bridge 参数启动。' };
  }

  try {
    // Direct loopback only. Never follow redirects or retry a mutating action.
    const req = http.request({
      hostname: '127.0.0.1',
      port: config.port,
      agent: false,
      method: payload ? 'POST' : 'GET',
      path: endpoint,
      headers: {
        Authorization: 'Bearer ' + config.token,
        'Content-Type': 'application/json'
      },
      signal: AbortSignal.any([signal, AbortSignal.timeout(7000)])
    });
    const res = await new Promise((resolve, reject) => {
      req.once('response', resolve);
      req.on('error', reject);
      req.end(payload ? JSON.stringify(payload) : undefined);
    });
    const chunks = [];
    let size = 0;
    for await (const chunk of res) {
      size += chunk.length;
      if (size > 128 * 1024) throw new Error('Response too large');
      chunks.push(chunk);
    }
    if (![200, 400, 401, 503].includes(res.statusCode)) {
      return { ok: false, error: 'unexpected-bridge-response' };
    }
    const result = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (typeof result?.ok !== 'boolean' || result.ok !== (res.statusCode === 200)) {
      return { ok: false, error: 'invalid-bridge-response' };
    }
    return result;
  } catch {
    return { ok: false, error: 'bridge-request-failed', hint: '请确认桌宠正在运行。操作结果未知，重试前先查询状态。' };
  }
}

module.exports = { callBridge };

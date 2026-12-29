'use strict';

const { spawn } = require('node:child_process');

// Keep this channel private to the desktop pet. The helper only sends four
// little-endian float32 levels, never the system audio or the device name.
const FRAME_BYTES = 16;
const SILENT = Object.freeze({ bass: 0, mid: 0, high: 0, level: 0 });

function createAudioMonitor({ executable, onLevels, onStatus, onFailure, spawnProcess = spawn }) {
  let active = null;

  function stop() {
    const child = active;
    if (!child) return;
    active = null;
    child.stdin.end(); // EOF lets the helper release its native audio resources.
    const forceStop = setTimeout(() => {
      if (child.exitCode === null && !child.killed) child.kill();
    }, 500);
    forceStop.unref();
    child.once('close', () => clearTimeout(forceStop));
  }

  function start() {
    if (active) return;
    let child;
    try {
      child = spawnProcess(executable, ['--listen'], {
        windowsHide: true,
        stdio: ['pipe', 'pipe', 'ignore']
      });
    } catch {
      onStatus('unavailable');
      onFailure?.();
      return;
    }
    active = child;
    let state = '';
    let pending = Buffer.alloc(0);

    function publish(next) {
      if (state === next) return;
      state = next;
      if (next === 'unavailable') onLevels(SILENT);
      onStatus(next);
    }

    function failed() {
      if (active !== child) return;
      stop();
      publish('unavailable');
      onFailure?.();
    }

    child.on('error', failed);
    child.stdin.on('error', failed);
    child.stdout.on('error', failed);
    child.once('close', () => {
      if (active !== child) return;
      active = null;
      publish('unavailable');
      onFailure?.();
    });
    child.stdout.on('data', chunk => {
      if (active !== child) return;
      const data = pending.length ? Buffer.concat([pending, chunk]) : chunk;
      let i = 0;
      for (; i + FRAME_BYTES <= data.length; i += FRAME_BYTES) {
        if (active !== child) return;
        const bass = data.readFloatLE(i);
        const mid = data.readFloatLE(i + 4);
        const high = data.readFloatLE(i + 8);
        const level = data.readFloatLE(i + 12);
        if (level === -1) {
          publish('unavailable');
          continue;
        }
        if (![bass, mid, high, level].every(v => v >= 0 && v <= 1)) {
          failed();
          return;
        }
        publish('listening');
        if (active === child) onLevels({ bass, mid, high, level });
      }
      pending = data.subarray(i);
    });
  }

  return { start, stop };
}

module.exports = { createAudioMonitor };

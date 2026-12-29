'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { PassThrough } = require('node:stream');
const { createAudioMonitor } = require('../src/audio/monitor');

function packet(...bands) {
  const data = Buffer.alloc(16);
  bands.forEach((value, i) => data.writeFloatLE(value, i * 4));
  return data;
}

function fixture() {
  const children = [], statuses = [], levels = [], failures = [];
  const monitor = createAudioMonitor({
    executable: 'helper.exe',
    spawnProcess(command, args, options) {
      assert.equal(command, 'helper.exe');
      assert.deepEqual(args, ['--listen']);
      assert.equal(options.windowsHide, true);
      assert.deepEqual(options.stdio, ['pipe', 'pipe', 'ignore']);
      const child = Object.assign(new EventEmitter(), {
        stdout: new PassThrough(), stdin: new PassThrough(), exitCode: null,
        kill() { this.killed = true; this.emit('close'); }
      });
      children.push(child);
      return child;
    },
    onStatus: s => statuses.push(s),
    onFailure: () => failures.push('stopped'),
    onLevels: v => levels.push(v)
  });
  return { monitor, children, statuses, levels, failures };
}

test('partial and batched packets, silence, device disconnect and reconnect', () => {
  const { monitor, children, statuses, levels } = fixture();
  monitor.start();
  monitor.start();
  assert.equal(children.length, 1);
  const child = children[0];
  const beat = packet(.5, .25, .125, .75), silent = packet(0, 0, 0, 0), lost = packet(0, 0, 0, -1);
  child.stdout.write(beat.subarray(0, 5));
  assert.equal(levels.length, 0);
  child.stdout.write(Buffer.concat([beat.subarray(5), silent, beat, lost, lost, silent]));
  assert.deepEqual(statuses, ['listening', 'unavailable', 'listening']);
  assert.deepEqual(levels[0], { bass: .5, mid: .25, high: .125, level: .75 });
  assert.deepEqual(levels[1], { bass: 0, mid: 0, high: 0, level: 0 });
  assert.deepEqual(levels, [levels[0], levels[1], levels[0], levels[1], levels[1]]);
  monitor.stop();
  monitor.stop();
  assert.ok(child.stdin.writableEnded);
  child.emit('close');
});

test('only an unexpected exit needs a retry, even if the last packet was unavailable', () => {
  const { monitor, children, statuses, failures } = fixture();
  monitor.start();
  children[0].stdout.write(packet(0, 0, 0, -1));
  assert.equal(failures.length, 0);
  children[0].emit('close');
  assert.deepEqual(statuses, ['unavailable']);
  assert.equal(failures.length, 1);
  monitor.start();
  monitor.stop();
  children[1].emit('close');
  assert.equal(failures.length, 1);
});

test('old process cannot affect the next trip, even with delayed events', () => {
  const { monitor, children, statuses, levels } = fixture();
  monitor.start();
  const first = children[0];
  first.stdout.write(Buffer.alloc(12));
  monitor.stop();
  monitor.start();
  const second = children[1];
  first.stdout.write(packet(1, 1, 1, 1));
  first.stdin.emit('error', new Error('broken pipe'));
  first.emit('close');
  second.stdout.write(packet(0, .5, 0, .5));
  assert.deepEqual(statuses, ['listening']);
  assert.deepEqual(levels, [{ bass: 0, mid: .5, high: 0, level: .5 }]);
  second.emit('close');
  assert.deepEqual(statuses, ['listening', 'unavailable']);
  assert.equal(levels.at(-1).level, 0);
});

test('invalid levels and failed processes degrade safely and permit restart', () => {
  const { monitor, children, statuses, levels } = fixture();
  for (const bad of [NaN, Infinity, -0.5, 1.01]) {
    monitor.start();
    const child = children.at(-1);
    child.stdout.write(packet(0, bad, 0, .25));
    assert.ok(child.stdin.writableEnded);
    child.emit('close');
  }
  monitor.start();
  const child = children.at(-1);
  child.emit('error', new Error('spawn failed'));
  child.emit('close');
  assert.deepEqual(statuses, Array(5).fill('unavailable'));
  assert.ok(levels.every(frame => frame.level === 0));
});

test('an unresponsive child is terminated after a bounded period', async () => {
  const { monitor, children, statuses } = fixture();
  monitor.start();
  monitor.stop();
  await new Promise(resolve => setTimeout(resolve, 600));
  assert.equal(children[0].killed, true);
  assert.deepEqual(statuses, []);
});

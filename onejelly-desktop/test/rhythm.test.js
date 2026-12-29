'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createRhythm } = require('../src/renderer/rhythm');

const quiet = { level: 0, bass: 0, mid: 0, high: 0 };
const kick = { level: .22, bass: .21, mid: .05, high: .03 };
const voice = { level: .1, bass: .02, mid: .085, high: .01 };
const clap = { level: .07, bass: .01, mid: .032, high: .06 };

test('silence and invalid measurements do not animate', () => {
  const r = createRhythm();
  for (const level of [0, .0004, NaN, Infinity, -1, 2]) {
    assert.equal(r.sample({ ...quiet, level }, 0), false);
    assert.equal(r.pose(0), null);
  }
  assert.equal(r.sample(kick, 30), true);
  assert.equal(r.sample(clap, 40), false);
  assert.equal(r.pose(600), null, 'stream stopped');
});

test('bass bounces, the middle band opens the mouth and treble winks', () => {
  const r = createRhythm();
  const compressions = [];
  for (const [i, signal] of [kick, voice, clap].entries()) {
    const t = i * 500;
    assert.equal(r.sample(signal, t), true);
    const pose = r.pose(t + 170);
    if (i === 0) assert.ok(pose.smile && pose.jump > 8 && pose.stretch > 0);
    if (i === 1) assert.ok(pose.chat && pose.jump < 6);
    if (i === 2) assert.ok(pose.wink && pose.jump < 4);
    compressions.push(r.pose(t + 25).squash);
    for (let n = 1; n <= 14; n++) assert.equal(r.sample(quiet, t + n * 32), false);
  }
  assert.ok(compressions[0] > 0.8 && compressions[2] > 0.3);
  assert.ok(compressions[0] > compressions[1] && compressions[1] > compressions[2]);
  assert.equal(r.pose(1800), null, 'silence');
});

test('a sustained tone triggers one onset; tempo changes follow the input', () => {
  const r = createRhythm();
  let hits = 0;
  for (let t = 0; t < 3000; t += 30) {
    if (r.sample(voice, t)) hits++;
    const pose = r.pose(t);
    assert.ok(pose.jump >= 0 && pose.jump < 11 && Math.abs(pose.x) <= 5);
    if (t > 600) assert.equal(pose.jump, 0);
  }
  assert.equal(hits, 1);
  for (const dt of [750, 500, 333, 285, 625]) {
    const r = createRhythm();
    for (let i = 0; i < 12; i++) {
      const t = 5000 + i * dt;
      assert.equal(r.sample(i % 2 ? voice : kick, t), true, 'missed beat at ' + dt + ' ms');
      for (let j = 30; j < dt; j += 30) assert.equal(r.sample(quiet, t + j), false);
    }

  }
});

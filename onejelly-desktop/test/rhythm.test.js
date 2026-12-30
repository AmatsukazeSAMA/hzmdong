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
  for (const ms of [NaN, Infinity, -Infinity]) {
    assert.equal(r.sample(kick, ms), false);
    assert.equal(r.pose(ms), null);
  }
  assert.equal(r.sample(kick, 30), true);
  assert.equal(r.sample(voice, 20), false);
  assert.ok(Number.isFinite(r.pose(80).squash));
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

test('steady drums vary the visible hop and side step; the ears trail the landing', () => {
  const r = createRhythm();
  const steps = new Set();
  for (let i = 0; i < 8; i++) {
    const t = i * 500;
    assert.equal(r.sample(kick, t), true);
    const up = r.pose(t + 175);
    r.sample(kick, t + 180);
    r.sample(quiet, t + 210);
    const landing = r.pose(t + 340);
    assert.ok(up.stretch > 0.5 && landing.squash > 0.25);
    assert.equal(landing.jump, 0);
    assert.ok(Math.round(r.pose(t + 420).jump) >= 1, 'visible rebound');
    assert.notEqual(up.ear, up.leftEar);
    assert.equal(up.ear, landing.leftEar);
    assert.equal(up.leftEar, landing.ear);
    steps.add([Math.round(up.jump), Math.abs(Math.round(up.x))].join(','));
  }
  assert.ok(steps.size >= 3, 'the same drum should do more than mirror one arc');
});

test('quick changes keep the body in flight; offbeats can move just the face', () => {
  const r = createRhythm();
  assert.equal(r.sample(kick, 0), true);
  assert.equal(r.sample(clap, 120), false);
  assert.ok(r.pose(190).wink && r.pose(190).jump > 8);
  const inFlight = r.pose(270);
  assert.ok(inFlight.jump > 2);
  assert.equal(r.sample(voice, 270), true);
  const next = r.pose(270);
  for (const key of ['jump', 'x', 'stretch', 'squash']) assert.equal(next[key], inFlight[key]);
  assert.ok(r.pose(340).chat);
});

test('a quiet kick stays small and recovers after a loud passage with coalesced silence', () => {
  const soft = { bass: .009, mid: .002, high: .001, level: .01 };
  for (const skipSilence of [true, false]) {
    const r = createRhythm();
    assert.equal(r.sample(kick, 0), true);
    const loudHeight = r.pose(170).jump;
    r.sample(quiet, 30);
    if (!skipSilence) for (let t = 60; t < 12000; t += 30) r.sample(quiet, t);
    assert.equal(r.pose(12000), null);
    assert.equal(r.sample(soft, 12000), true);
    const softHeight = r.pose(12170).jump;
    assert.ok(softHeight > 1 && softHeight < loudHeight * .6);
  }
});

test('a drum split across capture packets keeps its launch time and reaches the same height', () => {
  const full = createRhythm();
  full.sample(kick, 0);
  for (const fraction of [.02, .1, .3, .65]) {
    const r = createRhythm();
    const partial = Object.fromEntries(Object.entries(kick).map(([k, v]) => [k, v * fraction]));
    assert.equal(r.sample(partial, 0), true);
    assert.equal(r.sample(kick, 30), false);
    assert.equal(r.pose(120).jump, full.pose(120).jump);
    assert.equal(Math.round(r.pose(180).jump), Math.round(full.pose(180).jump));
  }
  const fast = createRhythm();
  for (let t = 0; t < 2400; t += 300) {
    fast.sample(kick, t);
    fast.sample(quiet, t + 30);
  }
  assert.equal(fast.sample({ level: .033, bass: .032, mid: .007, high: .004 }, 2400), true);
  const height = fast.pose(2460).jump;
  assert.ok(height > 0, 'already airborne when the peak arrives');
  assert.equal(fast.sample(kick, 2460), false);
  assert.equal(fast.pose(2460).jump, height);
  assert.ok(fast.pose(2500).jump > 8);
});

test('rendering frequency cannot change the next pose or any subsequent beat', () => {
  const fast = createRhythm(), slow = createRhythm();
  for (let t = 0; t < 6000; t += 30) {
    const levels = t % 300 ? quiet : t % 600 ? kick : voice;
    assert.equal(fast.sample(levels, t), slow.sample(levels, t));
    for (let i = 0; i < 27; i += 7) fast.pose(t + i);
    assert.deepEqual(fast.pose(t + 28), slow.pose(t + 28));
  }
});

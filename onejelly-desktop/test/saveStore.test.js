'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createSaveStore, validateSave, shouldSkipStaleWrite } = require('../src/main/saveStore');

function makeValidSave(overrides = {}) {
  return {
    stage: 'live',
    hue: 2,
    generation: 0,
    layout: {},
    name: '小冻',
    gender: 0,
    ...overrides
  };
}

function makeTempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'onejelly-save-test-'));
}

test('validateSave accepts valid save and rejects missing layout / bad hue / bad stage', () => {
  assert.equal(validateSave(makeValidSave()).valid, true);
  assert.equal(validateSave(null).valid, false);
  assert.equal(validateSave([]).valid, false);
  assert.equal(validateSave(makeValidSave({ stage: 'invalid' })).valid, false);
  assert.equal(validateSave(makeValidSave({ layout: null })).valid, false);
  assert.equal(validateSave(makeValidSave({ layout: [] })).valid, false);
  assert.equal(validateSave(makeValidSave({ hue: 15 })).valid, true);
  assert.equal(validateSave(makeValidSave({ hue: -1 })).valid, false);
  assert.equal(validateSave(makeValidSave({ hue: 16 })).valid, false);
  assert.equal(validateSave(makeValidSave({ hue: 1.5 })).valid, false);
});

test('first-run -> write -> reload -> backup creation works atomically', async () => {
  const dir = makeTempDir();
  try {
    const store = createSaveStore(dir);
    const first = await store.load();
    assert.equal(first.status, 'first-run');
    assert.equal(first.data, null);

    const v1 = makeValidSave({ name: '青冻', hue: 0 });
    const w1 = await store.write(v1);
    assert.equal(w1.ok, true);

    const v2 = makeValidSave({ name: '蓝冻', hue: 2 });
    const w2 = await store.write(v2);
    assert.equal(w2.ok, true);

    assert.equal(fs.existsSync(store.savePath), true);
    assert.equal(fs.existsSync(store.backupPath), true);

    // Reload from fresh store instance
    const store2 = createSaveStore(dir);
    const loaded = await store2.load();
    assert.equal(loaded.status, 'ok');
    assert.equal(loaded.data.name, '蓝冻');
    assert.equal(loaded.data.hue, 2);
    assert.equal(loaded.hasBackup, true);

    // Backup holds prior valid save (v1)
    const bak = JSON.parse(fs.readFileSync(store.backupPath, 'utf8'));
    assert.equal(bak.name, '青冻');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('corrupt JSON, missing layout, and out-of-range hue block overwrites and preserve original file', async () => {
  const cases = [
    { label: 'corrupt JSON', content: '{broken json' },
    { label: 'missing layout', content: JSON.stringify({ stage: 'live', hue: 3 }) },
    { label: 'hue out of range', content: JSON.stringify({ stage: 'live', hue: 16, layout: {} }) }
  ];

  for (const tc of cases) {
    const dir = makeTempDir();
    try {
      const store = createSaveStore(dir);
      // Seed valid backup first
      await store.write(makeValidSave({ name: '原冻', hue: 4 }));
      await store.write(makeValidSave({ name: '新冻', hue: 5 }));
      // Corrupt primary save on disk
      fs.writeFileSync(store.savePath, tc.content, 'utf8');

      const freshStore = createSaveStore(dir);
      const res = await freshStore.load();
      assert.equal(res.status, 'corrupt', tc.label);
      assert.equal(res.hasBackup, true, tc.label);
      assert.equal(freshStore.isBlocked(), true, tc.label);

      // Attempting to write a fresh game MUST be blocked
      const blockedWrite = await freshStore.write(makeValidSave({ stage: 'start', hue: 0 }));
      assert.equal(blockedWrite.ok, false, tc.label);
      assert.equal(blockedWrite.blocked, true, tc.label);
      // Original corrupt file remains untouched on disk
      assert.equal(fs.readFileSync(store.savePath, 'utf8'), tc.content, tc.label);

      // Recovering from backup archives corrupt file and restores valid backup
      const rec = await freshStore.recoverFromBackup();
      assert.equal(rec.ok, true, tc.label);
      assert.equal(rec.data.name, '原冻', tc.label);
      assert.ok(rec.archivedPath && fs.existsSync(rec.archivedPath), tc.label);
      assert.equal(freshStore.isBlocked(), false, tc.label);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

test('generation and gone-state protection prevent stale writes', async () => {
  assert.equal(shouldSkipStaleWrite({ generation: 2, stage: 'live' }, { generation: 1, stage: 'live' }), true);
  assert.equal(shouldSkipStaleWrite({ generation: 1, stage: 'gone' }, { generation: 1, stage: 'live' }), true);
  assert.equal(shouldSkipStaleWrite({ generation: 1, stage: 'gone' }, { generation: 2, stage: 'start' }), false);

  const dir = makeTempDir();
  try {
    const store = createSaveStore(dir);
    await store.load();
    await store.write(makeValidSave({ generation: 1, stage: 'gone', hue: 3 }));
    const stale = await store.write(makeValidSave({ generation: 1, stage: 'live', hue: 3 }));
    assert.equal(stale.ok, true);
    assert.equal(stale.skipped, true);

    const disk = JSON.parse(fs.readFileSync(store.savePath, 'utf8'));
    assert.equal(disk.stage, 'gone');

    // Advancing generation is allowed
    const nextGen = await store.write(makeValidSave({ generation: 2, stage: 'start', hue: 6 }));
    assert.equal(nextGen.ok, true);
    assert.equal(nextGen.skipped, undefined);
    const disk2 = JSON.parse(fs.readFileSync(store.savePath, 'utf8'));
    assert.equal(disk2.generation, 2);
    assert.equal(disk2.stage, 'start');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('unwritable save path returns clean error without crashing', async () => {
  const dir = makeTempDir();
  try {
    // Point saveDir at a regular file so mkdir/open fails cleanly
    const blocker = path.join(dir, 'not-a-dir');
    fs.writeFileSync(blocker, 'x', 'utf8');
    const store = createSaveStore(blocker);
    const res = await store.write(makeValidSave());
    assert.equal(res.ok, false);
    assert.match(res.error, /存档写入失败/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('serialized concurrent writes complete cleanly in order via flush()', async () => {
  const dir = makeTempDir();
  try {
    const store = createSaveStore(dir);
    await store.load();
    const promises = [];
    for (let i = 0; i < 15; i++) {
      promises.push(store.write(makeValidSave({ hue: i % 8, name: `冻${i}` })));
    }
    const results = await Promise.all(promises);
    await store.flush();
    assert.equal(results.every((r) => r.ok), true);
    const finalSave = JSON.parse(fs.readFileSync(store.savePath, 'utf8'));
    assert.equal(finalSave.name, '冻14');
    assert.equal(finalSave.hue, 14 % 8);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

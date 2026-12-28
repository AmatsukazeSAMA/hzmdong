'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  PET_WIN_W,
  PET_WIN_H,
  PET_ANCHOR_X,
  PET_ANCHOR_Y,
  computeOpenBounds,
  computeDragBounds,
  clampDragEndBounds,
  ensureWindowOnDisplays
} = require('../src/main/displayBounds');

const primary100 = {
  id: 1,
  scaleFactor: 1,
  bounds: { x: 0, y: 0, width: 1920, height: 1080 },
  workArea: { x: 0, y: 0, width: 1920, height: 1040 }
};

const leftNegative125 = {
  id: 2,
  scaleFactor: 1.25,
  bounds: { x: -1536, y: 0, width: 1536, height: 864 },
  workArea: { x: -1536, y: 0, width: 1536, height: 824 }
};

const right150 = {
  id: 3,
  scaleFactor: 1.5,
  bounds: { x: 1920, y: -120, width: 1280, height: 720 },
  workArea: { x: 1920, y: -120, width: 1280, height: 680 }
};

test('computeOpenBounds clamps drag drop near edges and negative monitor coordinates', () => {
  // Drop near bottom-right corner of primary display
  const b1 = computeOpenBounds({
    anchorPoint: { x: 1915, y: 1035 },
    displays: [primary100, leftNegative125, right150],
    primaryDisplay: primary100
  });
  assert.equal(b1.width, PET_WIN_W);
  assert.equal(b1.height, PET_WIN_H);
  assert.equal(b1.x, 1920 - PET_WIN_W);
  assert.equal(b1.y, 1040 - PET_WIN_H);

  // Drop on left secondary monitor with negative X coordinates (125% DPI)
  const b2 = computeOpenBounds({
    anchorPoint: { x: -800, y: 400 },
    displays: [primary100, leftNegative125, right150],
    primaryDisplay: primary100
  });
  assert.equal(b2.x, -800 - PET_ANCHOR_X);
  assert.equal(b2.y, 400 - PET_ANCHOR_Y);
  assert.ok(b2.x >= leftNegative125.workArea.x);
  assert.ok(b2.x + b2.width <= leftNegative125.workArea.x + leftNegative125.workArea.width);

  // Drop near far-left edge of negative monitor clamps cleanly inside workArea
  const b3 = computeOpenBounds({
    anchorPoint: { x: -1530, y: 10 },
    displays: [primary100, leftNegative125],
    primaryDisplay: primary100
  });
  assert.equal(b3.x, -1536);
  assert.equal(b3.y, 0);
});

test('computeDragBounds maintains exact DIP size and smooth delta across mixed DPI and negative coords', () => {
  const anchorCursor = { x: 100, y: 300 };
  const anchorBounds = { x: 0, y: 170, width: PET_WIN_W, height: PET_WIN_H };

  // Drag left onto negative-X 125% monitor
  const movedLeft = computeDragBounds({
    anchorCursor,
    anchorBounds,
    currentCursor: { x: -500, y: 260 }
  });
  assert.deepEqual(movedLeft, { x: -600, y: 130, width: PET_WIN_W, height: PET_WIN_H });

  // Drag right onto negative-Y 150% monitor
  const movedRight = computeDragBounds({
    anchorCursor,
    anchorBounds,
    currentCursor: { x: 2200, y: -40 }
  });
  assert.deepEqual(movedRight, { x: 2100, y: -170, width: PET_WIN_W, height: PET_WIN_H });

  const clamped = clampDragEndBounds(movedRight, [primary100, leftNegative125, right150], primary100);
  assert.equal(clamped.y, right150.workArea.y);
  assert.equal(clamped.width, PET_WIN_W);
  assert.equal(clamped.height, PET_WIN_H);
});

test('ensureWindowOnDisplays recovers pet when secondary monitor is unplugged', () => {
  // Pet was sitting on left negative-X secondary monitor
  const onSecondary = { x: -900, y: 300, width: PET_WIN_W, height: PET_WIN_H };

  // Secondary monitor unplugged; only primary remains
  const recovered = ensureWindowOnDisplays(onSecondary, [primary100], primary100);
  assert.equal(recovered.x, 0);
  assert.equal(recovered.y, 300);
  assert.equal(recovered.width, PET_WIN_W);
  assert.equal(recovered.height, PET_WIN_H);

  // Pet was on right monitor above primary (negative Y), now unplugged
  const onRight = { x: 2400, y: -80, width: PET_WIN_W, height: PET_WIN_H };
  const recovered2 = ensureWindowOnDisplays(onRight, [primary100], primary100);
  assert.equal(recovered2.x, 1920 - PET_WIN_W);
  assert.equal(recovered2.y, 0);
});

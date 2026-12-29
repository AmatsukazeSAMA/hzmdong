'use strict';

const PET_WIN_W = 220;
const PET_WIN_H = 220;
const PET_ANCHOR_X = 110;
const PET_ANCHOR_Y = 130;

function pointInRect(pt, rect) {
  return (
    pt.x >= rect.x &&
    pt.x < rect.x + rect.width &&
    pt.y >= rect.y &&
    pt.y < rect.y + rect.height
  );
}

function distSqToRect(pt, rect) {
  const dx = pt.x < rect.x ? rect.x - pt.x : pt.x > rect.x + rect.width ? pt.x - (rect.x + rect.width) : 0;
  const dy = pt.y < rect.y ? rect.y - pt.y : pt.y > rect.y + rect.height ? pt.y - (rect.y + rect.height) : 0;
  return dx * dx + dy * dy;
}

function findNearestDisplay(pt, displays, primaryDisplay) {
  const list = Array.isArray(displays) && displays.length ? displays : primaryDisplay ? [primaryDisplay] : [];
  if (!list.length) {
    return {
      workArea: { x: 0, y: 0, width: 1280, height: 720 },
      bounds: { x: 0, y: 0, width: 1280, height: 720 }
    };
  }
  for (const d of list) {
    if (pointInRect(pt, d.workArea || d.bounds)) return d;
  }
  let best = list[0];
  let bestDist = distSqToRect(pt, best.workArea || best.bounds);
  for (let i = 1; i < list.length; i++) {
    const candidate = list[i];
    const dist = distSqToRect(pt, candidate.workArea || candidate.bounds);
    if (dist < bestDist) {
      best = candidate;
      bestDist = dist;
    }
  }
  return best;
}

function clampWindowToWorkArea(x, y, width, height, workArea) {
  const maxX = Math.max(workArea.x, workArea.x + workArea.width - width);
  const maxY = Math.max(workArea.y, workArea.y + workArea.height - height);
  const clampedX = Math.min(maxX, Math.max(workArea.x, Math.round(x)));
  const clampedY = Math.min(maxY, Math.max(workArea.y, Math.round(y)));
  return { x: clampedX, y: clampedY, width, height };
}

function computeOpenBounds({
  anchorPoint = null,
  roomBounds = null,
  displays = [],
  primaryDisplay = null,
  width = PET_WIN_W,
  height = PET_WIN_H
}) {
  if (anchorPoint && Number.isFinite(anchorPoint.x) && Number.isFinite(anchorPoint.y)) {
    const targetDisplay = findNearestDisplay(anchorPoint, displays, primaryDisplay);
    const workArea = targetDisplay.workArea || targetDisplay.bounds;
    return clampWindowToWorkArea(
      anchorPoint.x - PET_ANCHOR_X,
      anchorPoint.y - PET_ANCHOR_Y,
      width,
      height,
      workArea
    );
  }

  if (roomBounds && Number.isFinite(roomBounds.x) && Number.isFinite(roomBounds.y)) {
    const center = {
      x: roomBounds.x + roomBounds.width / 2,
      y: roomBounds.y + roomBounds.height / 2
    };
    const targetDisplay = findNearestDisplay(center, displays, primaryDisplay);
    const workArea = targetDisplay.workArea || targetDisplay.bounds;

    const rightX = roomBounds.x + roomBounds.width + 12;
    const leftX = roomBounds.x - width - 12;
    const idealY = roomBounds.y + Math.round((roomBounds.height - height) / 2);

    if (rightX + width <= workArea.x + workArea.width) {
      return clampWindowToWorkArea(rightX, idealY, width, height, workArea);
    }
    if (leftX >= workArea.x) {
      return clampWindowToWorkArea(leftX, idealY, width, height, workArea);
    }
    return clampWindowToWorkArea(
      workArea.x + workArea.width - width - 24,
      workArea.y + workArea.height - height - 24,
      width,
      height,
      workArea
    );
  }

  const fallbackDisplay = primaryDisplay || displays[0];
  const workArea = (fallbackDisplay && (fallbackDisplay.workArea || fallbackDisplay.bounds)) || {
    x: 0,
    y: 0,
    width: 1280,
    height: 720
  };
  return clampWindowToWorkArea(
    workArea.x + workArea.width - width - 32,
    workArea.y + workArea.height - height - 32,
    width,
    height,
    workArea
  );
}

function computeDragBounds({ anchorCursor, anchorBounds, currentCursor, width = PET_WIN_W, height = PET_WIN_H }) {
  return {
    x: Math.round(anchorBounds.x + (currentCursor.x - anchorCursor.x)),
    y: Math.round(anchorBounds.y + (currentCursor.y - anchorCursor.y)),
    width,
    height
  };
}

// Electron rounds both edges of a DIP rectangle separately. On fractional
// displays choose the nearest integral device-pixel origin, so moving the
// transparent window doesn't repeatedly resize and clear its surface.
function alignPetBounds(bounds, displays, primaryDisplay, constrain = true) {
  const display = findNearestDisplay({
    x: bounds.x + PET_ANCHOR_X, y: bounds.y + PET_ANCHOR_Y
  }, displays, primaryDisplay);
  const scale = display.scaleFactor || 1;
  const step = [1, 2, 3, 4].find(n => Math.abs(n * scale - Math.round(n * scale)) < 1e-6) || 1;
  const area = display.workArea || display.bounds;
  const origin = display.bounds || area;
  function snap(n, start, min, size, length) {
    const v = Math.round((n - start) / step);
    if (!constrain) return start + v * step;
    const a = Math.ceil((min - start) / step);
    const b = Math.floor((min + size - length - start) / step);
    return a > b ? min : start + Math.max(a, Math.min(b, v)) * step;
  }
  return {
    x: snap(bounds.x, origin.x, area.x, area.width, PET_WIN_W),
    y: snap(bounds.y, origin.y, area.y, area.height, PET_WIN_H),
    width: PET_WIN_W,
    height: PET_WIN_H
  };
}

function clampDragEndBounds(bounds, displays, primaryDisplay) {
  return alignPetBounds(bounds, displays, primaryDisplay);
}

function ensureWindowOnDisplays(bounds, displays, primaryDisplay) {
  return clampDragEndBounds(bounds, displays, primaryDisplay);
}

module.exports = {
  PET_WIN_W,
  PET_WIN_H,
  PET_ANCHOR_X,
  PET_ANCHOR_Y,
  findNearestDisplay,
  clampWindowToWorkArea,
  computeOpenBounds,
  computeDragBounds,
  alignPetBounds,
  clampDragEndBounds,
  ensureWindowOnDisplays
};

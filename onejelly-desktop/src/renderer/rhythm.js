'use strict';

// Consume RMS measurements at the capture rate. Paint the motion on a separate
// clock so that fast displays, frame skips and a stalled meter keep the same pace.
function createRhythm() {
  const clamp = x => Math.max(0, Math.min(1, x));
  const previous = [0, 0, 0, 0];
  const average = [0, 0, 0, 0];
  const weights = [1.0, 0.58, 0.68, 0.88];
  let lastSample = -Infinity, lastSound = -Infinity, lastBeat = -Infinity;
  let period = 500, strength = 0, direction = 1, step = 0;
  let amplitude = 0, peak = 0.03, noise = 0;
  let bassBeat = false, trebleBeat = false, voice = false;

  function sample({ bass, mid, high, level }, ms) {
    const bands = [bass, mid, high, level];
    if (!bands.every(x => Number.isFinite(x) && x >= 0 && x <= 1) || ms < lastSample) return false;
    const dt = Math.min(ms - lastSample, 1200);
    lastSample = ms;
    if (dt > 250) {
      // Silence is coalesced by the main process. Do not treat the first
      // transient afterwards as a long sample of the ambient level.
      previous.fill(0);
      average.fill(0);
      noise = 0;
    }
    const learnMs = Math.min(45, dt);
    peak = Math.max(0.012, level, peak * Math.exp(-dt / 2200));
    const volume = Math.sqrt(level / peak) * clamp((level - 0.001) / 0.006);
    if (level > 0.001) {
      lastSound = ms;
      amplitude += (volume - amplitude) * (1 - Math.exp(-dt / (volume > amplitude ? 42 : 145)));
    }

    // Listen for rises, not just loudness. A constant loud tone must not
    // restart the hop on every packet, or a quiet passage keep it bouncing.
    let rise = 0;
    const blend = 1 - Math.exp(-learnMs / 320);
    for (let i = 0; i < bands.length; i++) {
      const v = bands[i];
      const delta = Math.max(0, v - previous[i]);
      const contrast = delta / (0.001 + average[i] + peak * 0.05);
      rise = Math.max(rise, weights[i] * contrast);
      average[i] += (v - average[i]) * blend;
      previous[i] = v;
    }
    const since = ms - lastBeat;
    const onset = volume > 0.22 && since > Math.max(185, period * 0.43) && rise > 0.39 + noise * 1.5;
    noise += (Math.min(1.4, rise) - noise) * (1 - Math.exp(-learnMs / 650));
    if (!onset) return false;

    if (since >= 245 && since <= 1000) period += (since - period) * 0.46;
    else if (since > 1500) period = 500;
    lastBeat = ms;
    strength = clamp(volume * (0.50 + 0.5 * clamp(rise / 1.8)));
    direction = -direction;
    step = (step + 1) % 4;
    bassBeat = bass > Math.max(0.36 * level, mid * 0.75);
    trebleBeat = high > Math.max(0.27 * level, mid * 0.62);
    voice = !bassBeat && !trebleBeat && mid > level * 0.48;
    return true;
  }

  function pose(ms) {
    // A stopped stream and a stream of zeros both settle back into the normal idle animation.
    const fade = clamp(1 - Math.max(0, ms - lastSound - 120) / 440);
    if (!fade) return null;
    const progress = clamp((ms - lastBeat) / Math.min(545, period * 0.91));
    const lift = clamp((progress - 0.11) / 0.64);
    const jump = 4 * lift * (1 - lift);
    const spring = Math.sin(Math.PI * clamp(progress / 0.11))
      + 0.62 * Math.sin(Math.PI * clamp((progress - 0.75) / 0.25));
    const wave = Math.sin(Math.PI * progress) * strength * fade;
    const energy = amplitude * fade;
    const accent = strength * fade;
    const amount = bassBeat ? 10 : trebleBeat ? 3 : step === 0 ? 7 : 4;
    const express = progress > 0.08 && progress < 0.77 && accent > 0.22;

    return {
      jump: jump * accent * amount,
      x: direction * wave * (bassBeat ? 3 : 5),
      squash: spring * accent * 0.87 + energy * 0.16 * Math.sin(ms / 180),
      stretch: jump * accent * (bassBeat ? 0.72 : 0.34),
      look: Math.round(direction * wave * 2),
      ear: direction > 0 && wave > 0.2 ? 1 : 0,
      leftEar: direction < 0 && wave > 0.2 ? 1 : 0,
      smile: express && (bassBeat || step === 0),
      wink: express && trebleBeat ? direction : 0,
      chat: express && voice && progress < 0.60,
      blink: express && !trebleBeat && progress > 0.65 && step === 2
    };
  }

  return { sample, pose };
}

if (typeof module !== 'undefined') module.exports = { createRhythm };

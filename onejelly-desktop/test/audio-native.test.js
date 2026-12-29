'use strict';

// Exercise the native DSP with in-memory test vectors only. No audio device
// is opened, even on CI runners without an audio service or permissions.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { execFileSync } = require('node:child_process');
const { compileAudio, compileMacAudio } = require('../scripts/build-audio');

const probe = String.raw`
using System;
using System.IO;
using System.Runtime.InteropServices;

class Probe {
    static void Main() {
        var reader = new BinaryReader(Console.OpenStandardInput());
        var writer = new BinaryWriter(Console.OpenStandardOutput());
        int count = reader.ReadInt32();
        for (int i = 0; i < count; i++) {
            var format = reader.ReadBytes(40);
            var samples = reader.ReadBytes(reader.ReadInt32());
            var fmt = GCHandle.Alloc(format, GCHandleType.Pinned);
            var packet = GCHandle.Alloc(samples, GCHandleType.Pinned);
            int frames = samples.Length / BitConverter.ToInt16(format, 12);
            var meter = new BandMeter(fmt.AddrOfPinnedObject(), frames);
            var levels = new float[4];
            meter.Add(packet.AddrOfPinnedObject(), frames, 1);
            meter.ReadAndReset(levels);
            foreach (float v in levels) writer.Write(v);
            meter.Add(IntPtr.Zero, frames, 2);
            meter.ReadAndReset(levels);
            foreach (float v in levels) if (v != 0) throw new Exception("silent packet");
            meter.ReadAndReset(levels);
            foreach (float v in levels) if (v != 0) throw new Exception("empty packet");
            fmt.Free();
            packet.Free();
        }
    }
}
`;

function vector(rate, frequency, bits, floating, extended) {
  const stride = 2 * bits / 8, bytes = stride * (rate / 10);
  const data = Buffer.alloc(44 + bytes);
  data.writeUInt16LE(extended ? 0xfffe : floating ? 3 : 1, 0);
  data.writeUInt16LE(2, 2);
  data.writeUInt32LE(rate, 4);
  data.writeUInt16LE(stride, 12);
  data.writeUInt16LE(bits, 14);
  if (extended) {
    data.writeUInt16LE(22, 16);
    Buffer.from('0100000000001000800000aa00389b71', 'hex').copy(data, 24);
    if (floating) data[24] = 3;
  }
  data.writeUInt32LE(bytes, 40);
  for (let i = 0; i < rate / 10; i++) {
    const sample = .5 * Math.sin(i * Math.PI * 2 * frequency / rate);
    // Opposite phases should not disappear when combining the channels.
    for (let channel = 0; channel < 2; channel++) {
      const value = channel ? -sample : sample;
      const offset = 44 + i * stride + channel * bits / 8;
      if (floating) data.writeFloatLE(value, offset);
      else data.writeIntLE(Math.round(value * 2 ** (bits - 1)), offset, bits / 8);
    }
  }
  return data;
}

function checkLevels(reply, count) {
  assert.equal(reply.length, count * 16);
  for (let i = 0; i < count; i++) {
    const rms = reply.readFloatLE(i * 16 + 12);
    assert.ok(Math.abs(rms - Math.SQRT1_2 / 2) < .001);
    assert.ok(reply.readFloatLE(i * 16 + (i % 3) * 4) > .97 * rms);
  }
}

test('macOS meter separates bands in interleaved stereo, planar stereo and mono',
  { skip: process.platform !== 'darwin' }, () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'onejelly-band-test-'));
    const exe = path.join(dir, 'Probe');
    try {
      compileMacAudio(exe, path.join(__dirname, 'MacAudioProbe.mm'));
      checkLevels(execFileSync(exe, [], { timeout: 10000 }), 9);
    } finally {
      if (fs.existsSync(exe)) fs.unlinkSync(exe);
      fs.rmdirSync(dir);
    }
  });

test('Windows meter separates bass, mids and highs without stereo cancellation',
  { skip: process.platform !== 'win32' }, () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'onejelly-band-test-'));
    const file = path.join(dir, 'Probe.cs');
    const exe = path.join(dir, 'Probe.exe');
    try {
      fs.writeFileSync(file, probe);
      compileAudio(exe, ['/main:Probe', file]);
      const vectors = [];
      for (const [rate, bits, floating, extended] of [
        [48000, 32, true, true], [44100, 16, false, false],
        [96000, 24, false, true], [48000, 32, false, false]
      ]) {
        for (const frequency of [60, 800, 9000]) {
          vectors.push(vector(rate, frequency, bits, floating, extended));
        }
      }
      const header = Buffer.alloc(4);
      header.writeUInt32LE(vectors.length);
      const reply = execFileSync(exe, [], {
        windowsHide: true, input: Buffer.concat([header, ...vectors]), timeout: 10000
      });
      checkLevels(reply, vectors.length);
    } finally {
      for (const temp of [file, exe]) if (fs.existsSync(temp)) fs.unlinkSync(temp);
      fs.rmdirSync(dir);
    }
  });

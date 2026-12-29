'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const root = path.resolve(__dirname, '..');
const sources = ['CoreAudio.cs', 'BandMeter.cs', 'PlaybackMeter.cs'].map(name =>
  path.join(root, 'src', 'audio', name));

function compileAudio(target, additionalArgs = []) {
  const compiler = ['Framework64', 'Framework'].map(dir =>
    path.join(process.env.SystemRoot, 'Microsoft.NET', dir, 'v4.0.30319', 'csc.exe')
  ).find(file => fs.existsSync(file));
  if (!compiler) throw new Error('找不到 Windows 自带的 .NET Framework 4 C# 编译器。');

  fs.mkdirSync(path.dirname(target), { recursive: true });
  execFileSync(compiler, [
    '/nologo', '/target:exe', '/platform:x64', '/optimize+', '/debug-', '/warnaserror+',
    '/out:' + target, ...sources, ...additionalArgs
  ], { cwd: root, windowsHide: true, stdio: 'inherit' });
}

function compileMacAudio(target, source = path.join(root, 'src', 'audio', 'PlaybackMeter.mm')) {
  fs.mkdirSync(path.dirname(target), { recursive: true });
  // Keep the small helper runnable even when the chosen package arch differs
  // from the Node executable doing the build (e.g. Node running under Rosetta).
  execFileSync('/usr/bin/xcrun', [
    '--sdk', 'macosx', 'clang++', '-std=c++17', '-fobjc-arc', '-fblocks', '-O2',
    '-mmacosx-version-min=14.2', '-arch', 'arm64', '-arch', 'x86_64',
    '-framework', 'Foundation',
    '-framework', 'CoreAudio', source, '-o', target
  ], { cwd: root, stdio: 'inherit' });
}

if (require.main === module) {
  const dir = path.join(root, 'out', 'audio');
  if (process.platform === 'win32') {
    compileAudio(path.join(dir, 'OneJellyAudio.exe'));
  } else if (process.platform === 'darwin') {
    const target = path.join(dir, 'OneJellyAudio');
    try {
      compileMacAudio(target);
    } catch (error) {
      if (process.env.npm_lifecycle_event !== 'prestart') throw error;
      // An absent or outdated macOS SDK should not prevent playing the game.
      fs.rmSync(target, { force: true });
      console.warn('声音分析器编译失败，请检查 Xcode 命令行工具。小冻仍可正常出门。');
    }
  }
}

module.exports = { compileAudio, compileMacAudio };

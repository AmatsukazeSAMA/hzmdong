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

if (require.main === module && process.platform === 'win32') {
  compileAudio(path.join(root, 'out', 'audio', 'OneJellyAudio.exe'));
}

module.exports = { compileAudio };

'use strict';

const path = require('node:path');

// Match Electron's default userData directory even when the client starts
// the stdio server from a different working directory with a reduced environment.
function bridgeLocation(platform = process.platform, env = process.env) {
  const mac = platform === 'darwin';
  const paths = platform === 'win32' ? path.win32 : path.posix;
  const key = mac ? 'HOME' : 'APPDATA';
  const root = env[key];
  if (!root || !paths.isAbsolute(root)) throw new Error('缺少有效的用户目录 ' + key);
  const appData = mac ? paths.join(root, 'Library', 'Application Support') : root;
  return {
    env: { [key]: root },
    file: paths.join(appData, 'OneJelly', 'bridge.json')
  };
}

module.exports = { bridgeLocation };

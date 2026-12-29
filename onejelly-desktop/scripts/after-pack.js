'use strict';

const fs = require('node:fs');
const path = require('node:path');

// Electron 45's Windows Error Reporting helper must match the renamed executable.
module.exports = async ({ electronPlatformName, appOutDir, packager }) => {
  if (electronPlatformName !== 'win32') return;
  const source = path.join(appOutDir, 'electron_wer.dll');
  const target = path.join(appOutDir, packager.appInfo.productFilename + '_wer.dll');
  if (fs.existsSync(source)) await fs.promises.rename(source, target);
};

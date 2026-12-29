'use strict';

function supportsAudioTap(version) {
  const [major, minor] = version.split('.').map(Number);
  return major > 14 || (major === 14 && minor >= 2);
}

// The application icon is opaque. Give AppKit a monochrome silhouette
// with transparent eyes and mouth that works in both menu bar appearances.
function createMenuBarIcon() {
  const { nativeImage } = require('electron');
  const rows = [
    '..................',
    '..##..........##..',
    '..####......####..',
    '..##############..',
    '..##############..',
    '..##############..',
    '..##############..',
    '.################.',
    '.####..####..####.',
    '.####..####..####.',
    '.################.',
    '.######.##.######.',
    '.#######..#######.',
    '..##############..',
    '...############...',
    '.....########.....',
    '..................',
    '..................'
  ];
  const image = nativeImage.createEmpty();
  for (const scaleFactor of [1, 2]) {
    const size = rows.length * scaleFactor;
    const buffer = Buffer.alloc(size * size * 4);
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        if (rows[Math.floor(y / scaleFactor)][Math.floor(x / scaleFactor)] === '#') {
          buffer[(y * size + x) * 4 + 3] = 255;
        }
      }
    }
    image.addRepresentation({ width: size, height: size, scaleFactor, buffer });
  }
  image.setTemplateImage(true);
  return image;
}

module.exports = { createMenuBarIcon, supportsAudioTap };

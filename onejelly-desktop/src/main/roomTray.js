'use strict';

const { Menu, Tray } = require('electron');
const { createMenuBarIcon } = require('./mac');

const mac = process.platform === 'darwin';
let icon = null;
let menu = null;

// Keep both native objects alive until the room is restored. On macOS the
// primary click opens the menu. On Windows it restores the room directly.
function create(name, windowsIcon, restore) {
  if (icon && !icon.isDestroyed()) return;
  icon = new Tray(mac ? createMenuBarIcon() : windowsIcon);
  icon.setToolTip(name);
  if (!mac) icon.on('click', restore);
}

function update({ restore, quit, toggleRhythm, showRhythm, following }) {
  if (!icon || icon.isDestroyed()) return;
  const items = [{ label: '显示小屋', click: restore }];
  if (showRhythm) {
    items.push({ label: '跟随系统声音律动', type: 'checkbox', checked: following, click: toggleRhythm });
  }
  items.push({ type: 'separator' }, { label: '退出', click: quit });
  menu = Menu.buildFromTemplate(items);
  icon.setContextMenu(menu);
}

function remove() {
  if (icon && !icon.isDestroyed()) icon.destroy();
  icon = null;
  menu = null;
}

module.exports = {
  create, update, remove,
  get icon() { return icon; },
  get menu() { return menu; }
};

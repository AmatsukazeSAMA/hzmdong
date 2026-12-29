'use strict';

const { bridgeLocation } = require('./bridgeLocation');

// Both Claude Desktop and Antigravity accept this stdio server entry.
const entry = {
  command: process.execPath,
  args: [require.resolve('./server')],
  env: bridgeLocation().env
};

console.log(JSON.stringify({ mcpServers: { onejelly: entry } }, null, 2));

'use strict';

// Both Claude Desktop and Antigravity accept this stdio server entry.
const entry = {
  command: process.execPath,
  args: [require.resolve('./server')],
  env: { APPDATA: process.env.APPDATA }
};

console.log(JSON.stringify({ mcpServers: { onejelly: entry } }, null, 2));

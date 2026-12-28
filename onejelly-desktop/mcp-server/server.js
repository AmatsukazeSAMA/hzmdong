'use strict';

const { McpServer } = require('@modelcontextprotocol/sdk/server/mcp.js');
const { StdioServerTransport } = require('@modelcontextprotocol/sdk/server/stdio.js');
const { z } = require('zod');
const { callBridge } = require('./bridgeClient');
const { name, version } = require('./package.json');

const server = new McpServer({ name, version });

function register(tool, description, shape, endpoint, action) {
  server.registerTool('onejelly_' + tool, {
    description,
    inputSchema: z.strictObject(shape),
    annotations: { readOnlyHint: !action, openWorldHint: false }
  }, async (params, { signal }) => {
    const result = await callBridge(endpoint, action ? { action, params } : null, signal);
    return {
      isError: !result.ok,
      content: [{ type: 'text', text: JSON.stringify(result) }],
      structuredContent: result
    };
  });
}

register('state', '查看小冻、房间和番茄钟。mealAt 和 drinkAt 为上次进食和喝水的毫秒时间戳，0 表示无记录。', {}, '/v1/state');
register('letters', '查看未读数、今日投信状态和可读回信，不签收。', {}, '/v1/letters');

function action(key, description, shape = {}) {
  const tool = key.replace('.', '_').replace(/[A-Z]/g, c => '_' + c.toLowerCase());
  register(tool, description, shape, '/v1/action', key);
}

action('desk.open', '申请让小冻外出到桌面。窗口异步打开，稍后可查询状态确认。');
action('desk.recall', '让桌面上的小冻回房。');
action('pet.pat', '在房间里轻拍小冻，和它打招呼。');
action('pet.feed', '喂小冻指定食物或饮料。egg 是生鸡蛋，会令小冻生病。', {
  item: z.enum([
    'tomato', 'carrot', 'squash', 'toast', 'apple', 'pear', 'milk', 'juice',
    'water', 'egg', 'fried', 'grilled', 'rounds', 'coins', 'greens', 'apples',
    'pears', 'pancake', 'tart', 'roll', 'gratin', 'roast', 'boat', 'pie',
    'pearPie', 'cake', 'orangeCake', 'sliceTomato', 'sliceCarrot', 'sliceSquash',
    'sliceApple', 'slicePear', 'sliceToast'
  ])
});
action('pet.bath', '打开或关闭花洒，省略 start 时切换开关。', { start: z.boolean().optional() });
action('pet.nap', '哄小冻小睡，按真实时间计时。');
action('pet.wake', '叫醒小冻。');
action('pet.activity', '让小冻看书、玩球或画画。', { kind: z.enum(['read', 'toy', 'draw']) });
action('pomodoro.toggle', '切换番茄钟。');
action('pomodoro.start', '启动番茄钟，专注 25 分钟后休息 5 分钟。');
action('pomodoro.stop', '停止当前番茄钟。');
action('room.setLamp', '打开或关闭台灯。', { on: z.boolean() });
action('room.setMusic', '打开或关闭房间音乐。', { on: z.boolean() });
action('room.setBlind', '设置百叶窗。closed 为 true 时合上。', { closed: z.boolean() });
action('room.nextPicture', '切换到下一幅挂画。');
action('letter.write', '用掉今天唯一的投信机会。可选文字只用于生成笔迹，不会原样寄出。', {
  text: z.string().max(200).optional()
});
action('letter.readNext', '签收并移除下一封可读回信，返回正文。只想预览时请用 onejelly_letters。');

server.connect(new StdioServerTransport()).catch(() => {
  console.error('OneJelly MCP Server 启动失败。');
  process.exitCode = 1;
});

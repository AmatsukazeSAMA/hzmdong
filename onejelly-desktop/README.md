# OneJelly — Electron Desktop Pet for Windows

这里是 Windows x64 桌宠的源码目录。要先了解玩法和按键，请看[仓库首页](../README.md)。本页说明编译、验证、声音处理和存档恢复。

## 从源码运行

使用 Windows 10 / 11 x64、[Node.js](https://nodejs.org/zh-cn/download) 22.12 或以上版本和 npm，建议使用 Node.js 24 LTS。解压整个仓库，在 `onejelly-desktop` 目录打开 PowerShell。

```powershell
node --version
npm.cmd --version
npm.cmd ci
npm.cmd start
```

`npm.cmd ci` 按锁文件安装依赖。启动和打包前，构建脚本会调用 Windows 的 .NET Framework 4 C# 编译器，把声音分析器生成到 `out\audio\OneJellyAudio.exe`。无需额外安装 Python 或 Node 原生编译工具。

## 生成便携版

先退出运行中的桌宠。只想收起窗口时使用最小化，完全退出可关闭主窗口或从托盘菜单选择「退出」。

```powershell
npm.cmd run test:unit
npm.cmd run test:room
npm.cmd run test:desktop
npm.cmd run build
```

- **单文件**。生成的 `dist\OneJelly.exe` 可单独移动，运行时会自动展开所需组件。首次构建可能需要下载打包工具。程序没有代码签名，Windows 可能会显示安全提示。
- **调试版**。运行 `npm.cmd run build:dir` 生成 `dist\win-unpacked`。使用这个目录时请保留目录内的全部文件，包括 `resources\audio`。
- **只重新编译声音分析器**。运行 `npm.cmd run audio:build`。直接使用 Electron 启动源码时，如果没有先生成分析器，小冻仍能出门，但不会跟随声音动作。

## 测试范围

| 命令 | 验证内容 |
| --- | --- |
| `npm.cmd run test:unit` | 存档保护、多屏边界、桥接、音频进程、频段计算和律动动作。使用内存里的信号，不播放声音。 |
| `npm.cmd run test:room` | 在隔离窗口中对照根目录 HTML，随后用真实预加载脚本和临时存档模拟拖动、取消、双指缩放、冰箱取物、画本越界和重新打开房间。 |
| `npm.cmd run test:desktop` | 在 Windows 打开临时窗口，验证慢读档、托盘、外出和召回。声音输入使用模拟频段。 |
| `node test/e2e.js` | 用本地 Electron 完整测试孵化、养成、桌宠交接、番茄钟、单实例和坏档恢复。 |
| `node test/e2e.js dist/OneJelly.exe` | 用实际便携文件重复完整流程。请在可交互的 Windows 桌面上运行。 |

完整测试使用临时用户目录，并在本机临时开启调试端口。它会执行真实的 D 键外出流程，启动并关闭本机声音分析器。测试不会读写玩家的正式存档。

## 窗口和输入

- 小屋先读取本地存档，再显示第一帧或恢复界面。最小化后收进系统托盘，房间暂停重画，时间和番茄钟继续推进。单击托盘图标只恢复小屋，双击小冻则同时召回桌宠。
- 桌宠为透明置顶窗口。只有小冻身体的像素响应鼠标，名字、计时器和周围透明区域均可穿透。按住后会保留这次操作，防止小冻跳动时丢失拖动。
- 按 <kbd>Esc</kbd>、切到其他窗口或失去指针捕获会取消房间里的拖动。固定的书本可以点读。阳台画本可以移动，即使有画或正在作画也可以拖动。

## 声音如何驱动动作

1. 只有在房间内按 <kbd>D</kbd>，且桌宠窗口已成功打开时，主进程才会启动声音分析器。拖出房间和使用 MCP 外出的桌宠不启用此功能。
2. 分析器通过 [Windows WASAPI 回环](https://learn.microsoft.com/windows/win32/coreaudio/loopback-recording) 读取默认多媒体播放设备的混音，在内存中计算整体音量和三个频段的强度。它不读取麦克风或画面，不保存音频。
3. 进程管道只传递四个强度值。桌宠通过 `onAudioLevels` 接收 `{ bass, mid, high, level }`，结合最近的响度变化与节拍间隔决定弹跳、挤压、摇摆和表情。房间、存档和 MCP 均不接收这些强度值。
4. 按 <kbd>R</kbd> 或使用托盘菜单可以暂停和恢复。选择会在本次运行期间保留。暂停、召回、桌宠窗口意外关闭和程序退出都会停止监听。声音停止时，小冻恢复日常动作。按住它时优先响应拖动和名牌操作。

连续的鼓点会交替带来高跳、侧移和小幅回弹。轻拍的幅度更小。快拍赶在落地之前到来时，小冻会从半空中的姿势接着动。短促的中高频还能在它跳跃时单独带动嘴形、眼睛和耳朵。持续的长音只引起轻摆，不会反复起跳。

## 常见问题

| 现象 | 处理方法 |
| --- | --- |
| 按 D 没反应 | 先完成取名，关闭弹窗，结束拖动和输入法组合，点一下房间空地。生病、在锅上受热、拒绝触摸或躲在冰箱里时不能外出。 |
| 小冻在桌面上但不跟拍 | 如果是拖出去的，先召回，再按 D 呼出。确认播放器使用 Windows 默认输出，尝试按 R 恢复。切换设备后等待片刻，分析器会重新连接。 |
| 找不到托盘图标 | 展开任务栏通知区域的隐藏图标，也可以再次运行同一程序来唤回小屋。 |
| 提示找不到 C# 编译器 | 确认 Windows 的 .NET Framework 4.x 组件完整，检查 `%SystemRoot%\Microsoft.NET\Framework64\v4.0.30319\csc.exe` 或同级 `Framework` 下的对应文件。 |
| 出现存档恢复提示 | 先用「打开存档文件夹」备份文件，再选「从上次有效备份恢复」或「重试读取」。只有决定重新养一只时才选「归档损坏文件并重新开始」。 |

桌宠存档在 `%APPDATA%\OneJelly\save\room.json`，写入时保留最近一次有效文件 `room.json.bak`。网站、离线 HTML 和桌宠的进度不会自动合并。

## 可选的 MCP 服务

普通运行不会开启桥接。需要 AI 客户端查询状态、照顾小冻或管理信件时，按[安装与连接指南](docs/MCP-BRIDGE.md)单独配置 `mcp-server`。

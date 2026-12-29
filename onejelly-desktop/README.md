# OneJelly — Electron Desktop Pet

这里是 `test/macos-electron` 分支的 Electron 桌宠源码，支持 macOS（Beta，适用于 Apple Silicon 和 Intel）和 Windows x64。要先了解玩法和按键，请看[仓库首页](../README.md)。本页说明编译、验证、声音处理和存档恢复。

## macOS（Beta）

准备 [Node.js](https://nodejs.org/zh-cn/download) 24 LTS 和带 macOS 14.2 或更高版本 SDK 的 Xcode 命令行工具。下载整个仓库，在 `onejelly-desktop` 目录打开终端。没有命令行工具时先执行一次 `xcode-select --install`，按系统提示安装。

```sh
node -p process.arch
npm ci
npm run build:dir
open dist/mac*/OneJelly.app
```

- `arm64` 对应 Apple Silicon，`x64` 对应 Intel。默认使用当前 Node 的架构生成应用。声音分析器包含这两种架构。
- 只想试玩可以运行 `npm start`。如果缺少编译工具，源码模式会跳过声音分析器，其他玩法可以继续。打包时要求编译成功。
- `npm run build` 会在 `dist` 下额外生成 DMG。应用使用本机临时签名，没有 Developer ID 签名和 Apple 公证，适合本机测试。构建不会发布到 GitHub。

### 系统声音

macOS 14.2 起可使用 [Core Audio Tap](https://developer.apple.com/documentation/coreaudio/capturing-system-audio-with-core-audio-taps)。首次按 **D** 让小冻出门时，按系统提示允许录制系统音频即可。拖出桌宠、通过 MCP 呼出、权限被拒或系统版本较低时，桌宠仍可独立活动。

如需调整，在「系统设置 → 隐私与安全 → [录屏与系统录音](https://support.apple.com/zh-cn/guide/mac-help/mchld6aa7d23/mac)」中检查 OneJelly 的仅录音权限。应用仍在运行时可按 **R** 重试，若系统要求重新打开则先退出。用 `npm start` 时，[系统可能把权限归给启动它的终端或 IDE](https://www.electronjs.org/docs/latest/api/desktop-capturer#macos-versions-142-or-higher)，建议从访达打开自己构建的应用。

## Windows

使用 Windows 10 / 11 x64、[Node.js](https://nodejs.org/zh-cn/download) 22.12 或以上版本和 npm，建议使用 Node.js 24 LTS。解压整个仓库，在 `onejelly-desktop` 目录打开 PowerShell。

```powershell
node --version
npm.cmd --version
npm.cmd ci
npm.cmd start
```

`npm.cmd ci` 按锁文件安装依赖。启动和打包前，构建脚本会调用 Windows 的 .NET Framework 4 C# 编译器，把声音分析器生成到 `out\audio\OneJellyAudio.exe`。无需额外安装 Python 或 Node 原生编译工具。

### 生成便携版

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

以下命令在 macOS 终端中把 `npm.cmd` 换成 `npm` 即可。单元测试会跳过另一平台的专用音频测试。

| 命令 | 验证内容 |
| --- | --- |
| `npm.cmd run test:unit` | 存档保护、多屏边界、桥接、音频进程、频段计算和律动动作。使用内存里的信号，不播放声音。 |
| `npm.cmd run test:room` | 在隔离窗口中对照根目录 HTML，随后用真实预加载脚本和临时存档模拟拖动、取消、双指缩放、冰箱取物、画本越界和重新打开房间。 |
| `npm.cmd run test:desktop` | 打开临时窗口，验证慢读档、最小化、菜单栏或托盘和召回。另测 8 轮取消后立即重开，其中 4 轮模拟动画确认丢失。在 Mac 上还会模拟订阅失败、恢复与取消。声音输入使用模拟频段。 |
| `node test/e2e.js` | 用本地 Electron 完整测试孵化、养成、桌宠交接、番茄钟、单实例和坏档恢复。 |
| `node test/e2e.js dist/OneJelly.exe` | 用实际便携文件重复完整流程。请在可交互的 Windows 桌面上运行。 |

端到端测试会创建临时存档，使用本机临时调试端口并关闭系统声音采集。macOS 构建完成后可执行 `node test/e2e.js dist/mac*/OneJelly.app`。11 个场景分成 5 组，各组用独立存档运行。一组失败后，其余组仍会执行，最终报告保留失败结果。

### GitHub Actions

[桌宠测试工作流](../.github/workflows/test-macos.yml) 只在向 `test/macos-electron` 推送应用、测试、构建脚本或依赖变更时自动运行。它会检查两种 Mac，Windows 按上面的命令在本机验证。只改文档不会占用云端机器。

在 [Actions 运行记录](https://github.com/AmatsukazeSAMA/hzmdong/actions?query=branch%3Atest%2Fmacos-electron) 中查看对应提交。某个平台因未分配到机器而取消时，可以只重新运行该作业。工作流只保留 3 天的游戏窗口截图，不上传安装包。

- 每台 Mac 在同一次分配中完成架构核对、声音分析器编译、窗口交互、DMG 安装、签名校验、端到端和 MCP 测试。Intel Mac 还会交叉构建 ARM 应用并检查可执行文件的架构。原生运行结果以对应平台的作业为准。
- 工作流优先从 DMG 复制出应用，在含中文和空格的目录里启动。如果镜像步骤失败，会继续测试构建目录里的应用。没有可运行的应用包时，改用源码运行。各自的测试目标会写入运行摘要，构建或校验失败依然会让作业报错。

### 手动体验

建议另在真实桌面上确认三件事。

1. 打开音频后按 D 授权，切换扬声器和耳机，再按 R 暂停或恢复。
2. 从其他应用直接按住小冻拖动，点透明边角确认下方窗口收到点击。跨 Retina 和普通屏幕观察位置和边缘。
3. 小屋最小化后切换桌面和全屏应用，检查桌宠、番茄钟和菜单栏恢复。按 ⌘Q，重新打开确认存档。

## 窗口和输入

- 小屋先读取本地存档，再显示第一帧或恢复界面。最小化后房间暂停重画，时间和番茄钟继续推进。Mac 可用菜单栏「显示小屋」或程序坞恢复，Windows 可单击托盘图标。双击小冻则同时召回桌宠。
- Mac 上若桌宠窗口在 2.5 秒内未订阅状态，小屋会在原来的 6 秒等待时间内重建一次隐藏窗口。期间按 D 取消，不会再弹出窗口。
- 桌宠为透明置顶窗口。只有小冻身体的像素响应鼠标，名字、计时器和周围透明区域均可穿透。按住后会保留这次操作，防止小冻跳动时丢失拖动。
- 按 <kbd>Esc</kbd>、切到其他窗口或失去指针捕获会取消房间里的拖动。固定的书本可以点读。阳台画本可以移动，即使有画或正在作画也可以拖动。

## 声音如何驱动动作

1. 只有在房间内按 <kbd>D</kbd>，且桌宠窗口已成功打开时，主进程才会启动声音分析器。拖出房间和使用 MCP 外出的桌宠不启用此功能。
2. 分析器通过 [Windows WASAPI 回环](https://learn.microsoft.com/windows/win32/coreaudio/loopback-recording) 或 macOS Core Audio Tap 读取默认播放设备的混音，在内存中计算整体音量和三个频段的强度。它不读取麦克风或画面，不保存音频。
3. 进程管道只传递四个强度值。桌宠通过 `onAudioLevels` 接收 `{ bass, mid, high, level }`，结合最近的响度变化与节拍间隔决定弹跳、挤压、摇摆和表情。房间、存档和 MCP 均不接收这些强度值。
4. 按 <kbd>R</kbd> 或使用菜单栏、托盘菜单可以暂停和恢复。选择会在本次运行期间保留。暂停、召回、桌宠窗口意外关闭和程序退出都会停止监听。声音停止时，小冻恢复日常动作。按住它时优先响应拖动和名牌操作。

## 常见问题

| 现象 | 处理方法 |
| --- | --- |
| 按 D 没反应 | 先完成取名，关闭弹窗，结束拖动和输入法组合，点一下房间空地。生病、在锅上受热、拒绝触摸或躲在冰箱里时不能外出。 |
| 小冻在桌面上但不跟拍 | 如果是拖出去的，先召回，再按 D 呼出。确认播放器使用系统默认输出，尝试按 R 恢复。切换设备后等待片刻，分析器会重新连接。 |
| 找不到托盘图标 | 展开任务栏通知区域的隐藏图标，也可以再次运行同一程序来唤回小屋。 |
| 提示找不到 C# 编译器 | 确认 Windows 的 .NET Framework 4.x 组件完整，检查 `%SystemRoot%\Microsoft.NET\Framework64\v4.0.30319\csc.exe` 或同级 `Framework` 下的对应文件。 |
| 出现存档恢复提示 | 先用「打开存档文件夹」备份文件，再选「从上次有效备份恢复」或「重试读取」。只有决定重新养一只时才选「归档损坏文件并重新开始」。 |

桌宠存档在 Windows 的 `%APPDATA%\OneJelly\save\room.json` 或 macOS 的 `~/Library/Application Support/OneJelly/save/room.json`。写入时保留最近一次有效文件 `room.json.bak`。网站、离线 HTML 和桌宠的进度不会自动合并。

## 可选的 MCP 服务

普通运行不会开启桥接。需要 AI 客户端查询状态、照顾小冻或管理信件时，按[安装与连接指南](docs/MCP-BRIDGE.md)单独配置 `mcp-server`。

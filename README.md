<h1 align="center">OneJelly — Electron Desktop Pet</h1>

<p align="center">
  <img src="onejelly-desktop/docs/electron-pet.gif" width="414" alt="三种配色的桌宠动作演示，分别跟拍张嘴、弹跳微笑和眨眼">
</p>

<p align="center">
  <strong>把「一颗小冻」养在 Windows 或 Mac 桌面上。</strong><br>
  按 <kbd>D</kbd> 让它跳出小屋，跟着电脑里播放的声音摇摆。双击它，就能一起回家。
</p>

<p align="center">
  <a href="#运行桌宠">运行桌宠</a> ·
  <a href="#桌面操作">桌面操作</a> ·
  <a href="docs/guide.md">图解新手指南</a> ·
  <a href="onejelly-desktop/README.md">构建与排错</a> ·
  <a href="onejelly-desktop/docs/MCP-BRIDGE.md">接入 MCP</a>
</p>

## 运行桌宠

这是 **Electron 桌宠版的 macOS Beta 分支**，支持 Apple Silicon 和 Intel Mac，也保留了 Windows 10 / 11 x64 版。小冻会浮在其他窗口上方，点它周围的透明区域仍能操作下方应用。收起小屋后，桌宠和番茄钟继续运行。

安装 [Node.js](https://nodejs.org/zh-cn/download) 22.12 或更高版本，建议 24 LTS。[下载 macOS 测试分支源码 ZIP](https://github.com/AmatsukazeSAMA/hzmdong/archive/refs/heads/test/macos-electron.zip)，解压整个仓库，在 `onejelly-desktop` 目录打开终端。

### macOS（Beta）

推荐使用 macOS 14.2 或更新版本。首次构建需要 [Xcode 命令行工具](https://developer.apple.com/documentation/xcode/installing-the-command-line-tools/)。使用与 Mac 芯片匹配的 Node.js。

```sh
npm ci
npm run build:dir
open dist/mac*/OneJelly.app
```

以后直接打开生成的 **OneJelly.app**。也可以把它复制到「应用程序」。只想快速试玩时，安装依赖后运行 `npm start`。体验声音律动建议使用自己构建的应用，便于在系统设置中识别授权对象。

### Windows

只在 Windows 上玩，可以直接使用 [Windows 主分支](https://github.com/AmatsukazeSAMA/hzmdong/tree/main)。要对照测试本分支，在 PowerShell 逐行运行以下命令。

```powershell
npm.cmd ci
npm.cmd start
```

想要单文件便携版，先退出程序，再在同一目录运行 `npm.cmd run build`，完成后打开 **`dist\OneJelly.exe`**。

## 第一次见面

打开左边的薄荷绿冰箱，依次点猫耳模具和彩色杯子。倒完后点木台上的模具，把它放回上层，关门等 **1 分钟**。再开门点小冻，输入一个字并选好性别，就能带它去桌面了。

<p align="center">
  <img src="onejelly-desktop/docs/electron-room.png" width="760" alt="Electron 房间实机画面，左侧是冰箱，中间的小冻冒出爱心，右边是书桌，阳台上有画本和小球">
</p>

给小冻吃饭，也别忘记喂水。它生气时，等 30 分钟或让它吃完一盘饭就能和好。想让它画画，把它拖到阳台的画本上。书桌上的书固定在原处，等它走近书桌后点书就能一起读。

[查看带图的孵化、烹饪、收纳、和好与寄信教程](docs/guide.md)

## 桌面操作

| 想做什么 | 操作 |
| --- | --- |
| 让小冻跟着音乐动 | 关掉弹窗，点一下小屋空地，按 <kbd>D</kbd>。低音让它弹跳，中频让它张嘴，高频会带动眨眼和耳朵。 |
| 暂停或恢复律动 | 小屋或桌宠获得焦点时按 <kbd>R</kbd>，小喇叭图标会短暂亮起。小屋收起后，也可以用 Mac 菜单栏或 Windows 托盘里的小冻图标切换。 |
| 只想安静陪伴 | 把小冻拖到小屋外的天空或窗口边缘再松手。这种外出方式不会启动音频监听。 |
| 移动桌宠 | 按住小冻拖动，可跨显示器移动。拖动桌宠不会累计房间里的搬动次数。 |
| 搬动放满东西的菜板 | 按住菜板上的物品约半秒再拖，可以连同菜板一起搬。直接拖只拿物品。 |
| 看名字 | 按住小冻约 5 秒，不移动。松开后名牌还会停留约 3 秒。 |
| 收起小屋 | 点最小化按钮，Mac 也可按 ⌘M。要恢复小屋，在 Mac 菜单栏选「显示小屋」或点程序坞图标，在 Windows 单击托盘图标。 |
| 让小冻回家 | 双击桌宠，或在小屋或桌宠获得焦点时再按 <kbd>D</kbd>。 |
| 保存并结束 | 关闭小屋，或从小冻图标的菜单选择「退出」。Mac 也可以按 ⌘Q。 |

### 小冻能听到什么？

只有按 **D** 呼出的桌宠会跟随系统默认播放设备的声音。系统通知和视频声音也可能让它动起来。程序在本机分析音量和低、中、高频强度，不打开麦克风，不截取屏幕，不保存或上传音频。暂停律动、召回小冻或退出程序都会停止监听。

Mac 的声音律动需要 macOS 14.2 或更新系统。首次使用时，系统可能请求录制系统音频的权限。拒绝后仍能照常玩。要重新启用，在「系统设置 → 隐私与安全 → [录屏与系统录音](https://support.apple.com/zh-cn/guide/mac-help/mchld6aa7d23/mac)」中允许应用仅录制系统音频，按系统提示重新打开应用。

### 存档在哪？

| 平台 | 存档文件 |
| --- | --- |
| macOS | `~/Library/Application Support/OneJelly/save/room.json` |
| Windows | `%APPDATA%\OneJelly\save\room.json` |

最近的有效备份为同目录的 `room.json.bak`。换电脑前请退出程序，备份整个 `save` 文件夹。

## 其他玩法

- **浏览器试玩**。打开根目录的 [index.html](index.html) 即可。网页版与 Electron 分开存档，网页小窗不包含菜单栏、托盘和系统声音律动。
- **可选的 AI 互动**。使用 [本地 MCP Server](onejelly-desktop/docs/MCP-BRIDGE.md) 查询状态、开灯、喂食或收信。默认关闭。通过 MCP 呼出桌宠也不会启动音频监听。

房间玩法基于[一颗小冻 2.12.7](https://github.com/k84t5rfb6r-ux/hzmdong/commit/1b9a1167c42295e6a1b0e3b54181a7cff5253488)。顶部动图用模拟频段演示三种配色与动作，实际游戏中一只小冻会随声音变换表情。

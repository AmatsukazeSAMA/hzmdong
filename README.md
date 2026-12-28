# 一颗小冻 · OneJelly 2.12.7

同步[上游 **2.12.7**](https://github.com/k84t5rfb6r-ux/hzmdong/commit/1b9a1167c42295e6a1b0e3b54181a7cff5253488)（完整保留 16 套配色、可移动小摆件、盘中食物单独拿取、直点水龙头开关水、像素动画、音效、音乐、中文界面与全部养成规则），并提供 **Windows 透明置顶桌宠单文件便携版（Electron）**。

[图解新手指南](docs/guide.md) 包含孵化、喂养、和好、收纳和写信的方法。

2.12.7 中，小冻生气后等 30 分钟或让它吃完一盘饭就能和好。小球可以收进水槽下方的抽屉。书桌上的四本书仍固定在原位，小冻在书桌附近时可以点书一起阅读。

## 下载与游玩

### Windows 桌面透明桌宠版（免安装）
1. 前往本仓库 [Releases](https://github.com/AmatsukazeSAMA/hzmdong/releases/latest) 下载 `OneJelly.exe`。
2. 双击即可离线运行，无需安装 Node.js 或任何附加文件，支持中文及带空格路径。
3. 仓库提供 GitHub Actions 构建流程。由于程序未签名，首次运行若弹出 Windows SmartScreen 提示，点击「更多信息 → 仍要运行」即可。

### 浏览器网页版
根目录 [index.html](./index.html) 基于 2.12.7，可直接用现代浏览器打开。网页和桌宠版均缓存静态场景和光照结果，拖动时会优先刷新画面。

## 桌宠操作说明

| 操作 | 效果 |
|---|---|
| 拖动小冻至房间外空白区域 / 窗口边缘松手 | 外出到桌面，出现在松手位置（限制在当前屏幕可用区内） |
| 房间聚焦时按 `D` | 外出或召回（输入名字、中文输入法组合、弹窗、拖动或长按连发时不触发） |
| 桌宠获得焦点时按 `D` | 召回小冻并恢复显示房间 |
| 桌面上按住小冻移动 | 跟手拖动，松手停在原地；不累计房间搬动次数、不触发拒碰 |
| 桌面上双击小冻 | 召回并恢复显示房间（单击不召回，避免拖动误触） |
| 持续按住小冻超过 5 秒 | 显示原版姓名与性别名牌，松开后保留约 3 秒；拖动取消长按，长按结束不触发双击 |
| 点击小冻轮廓外的透明区域 | 点击直接穿透到底层应用 |
| 最小化主房间窗口 | 桌宠继续显示，番茄钟与真实生命计时正常推进；双击桌宠可恢复房间 |
| 关闭桌宠窗口 / 关闭主窗口 | 关闭桌宠时小冻安全回房；关闭主窗口时等待保存完成后完整退出 |

## 存档与隐私说明

- **存档位置**：桌面版独立保存至 `%APPDATA%\OneJelly\save\room.json`（自动维护最近有效备份 `room.json.bak`）。在同一个 Windows 账户下，移动程序或升级桌宠版后可继续使用原有进度。
- **损坏保护**：写入采用串行化临时文件原子替换；若存档 JSON 损坏、缺少 `layout` 或颜色越界（0–15），程序会保留原文件并弹出恢复提示，不会直接用新开局覆盖。
- **完全离线与隔离**：应用启用 `contextIsolation` 与沙盒隔离，禁止外网连接、不收集遥测数据，也**不读取**浏览器个人配置或浏览器 `localStorage` 旧档（原网页版存档保持独立可用）。

## 本地 MCP 扩展接口（默认关闭）

Electron 版已预留仅限本机回环（`127.0.0.1`）+ 随机 Bearer Token 保护的本地 HTTP/IPC 扩展桥接接口，覆盖状态查询、基础互动、喂食照顾与信件读写，方便后续接入外部 MCP Server。**默认关闭**，普通玩家直接双击运行不会监听任何端口；启用方式与完整 API 文档见 [onejelly-desktop/docs/MCP-BRIDGE.md](./onejelly-desktop/docs/MCP-BRIDGE.md)。

## 开发者本地构建

环境要求：Windows x64、Node.js 20+（含 npm）。详见 [onejelly-desktop/README.md](./onejelly-desktop/README.md)。

```powershell
cd onejelly-desktop
npm ci
npm run test:unit
npm run test:room
npm start
npm run build
```

打包产物输出在 `onejelly-desktop/dist/OneJelly.exe`。

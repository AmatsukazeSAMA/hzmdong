# OneJelly 2.12.7 Windows 桌面版（透明桌宠）

基于一颗小冻 2.12.7 的 Windows Electron 桌宠，支持透明置顶、点击穿透和本地存档。

## 从源码运行和打包

在 Windows 10/11 x64 上安装 [Node.js](https://nodejs.org/zh-cn/download) 22.12 或更新版本（含 npm）。从仓库首页选择 **Code → Download ZIP**，完整解压，在 `onejelly-desktop` 目录打开 PowerShell。

```powershell
npm.cmd ci
npm.cmd run test:unit
npm.cmd run test:room
npm.cmd run build
```

- `ci` 按锁文件安装依赖。首次安装和打包要联网，构建完成后可以离线玩。
- `test:unit` 检查存档、显示器边界和桥接。`test:room` 会在隔离窗口中测试网页版和桌宠房间，所以要保留上一级的 `index.html`。
- 不打包也可以在安装依赖后用 `npm.cmd start` 启动。修改代码后先退出正在运行的实例，再启动或打包。
- `build` 生成 `dist\OneJelly.exe`。如果只需调试解包目录，可用 `npm.cmd run build:dir`。

## 玩家使用说明

1. 双击自己构建的 `dist\OneJelly.exe` 即可运行。单独运行桌宠无需安装 Node.js 或 Electron。
2. **外出到桌面**：
   - 在房间内按 `D` 键，或把小冻拖出房间外空白区域 / 窗口边缘后松手。
   - 出门条件与原版一致：处于 `live` 阶段，未生病、未在锅上受热、未拒碰、未躲藏、无弹窗且尚未外出。
3. **桌宠操作**：
   - **拖动**：按住小冻本体移动即可跟手拖动，松手停在原地；不会累计房间搬动次数或触发拒碰。
   - **双击回房**：双击小冻召回并恢复显示房间（单击不召回，避免拖动误触）。
   - **长按名牌**：按住小冻超过 5 秒显示原版姓名和性别名牌（同步 2.12.7 规则），松开后保留约 3 秒；拖动取消长按，长按结束不触发双击。
   - **快捷键回房**：房间或桌宠获得焦点时按 `D` 键可召回（仅在应用内生效，输入名字、中文输入法组合、弹窗、拖动或长按连发时不触发）。
   - **透明穿透**：点击小冻像素轮廓以外的透明区域会直接落到下方应用。
4. **窗口与退出**：
   - 最小化房间时，桌宠保持显示，番茄钟与真实生命计时继续运行；双击桌宠可恢复房间。
   - 关闭桌宠窗口或发生异常时，小冻自动安全回房。
   - 关闭主房间窗口时，程序等待存档写入完成后关闭桌宠并完整退出。再次打开 `OneJelly.exe` 若已有运行实例会自动激活原窗口。

## 存档说明

- 桌面版存档位于稳定的系统用户数据目录：
  `%APPDATA%\OneJelly\save\room.json`
- 最近一次有效备份位于：
  `%APPDATA%\OneJelly\save\room.json.bak`
- 桌面版使用固定的用户存档目录，在同一 Windows 账户下移动或升级 `OneJelly.exe` 后仍能读取原有进度。
- 写入采用串行化临时文件 + `fsync` + 原子替换；如遇到存档损坏、缺少 `layout` 或 `hue` 越界（0–15），程序会保留原文件并弹出恢复提示，不会直接覆盖为新存档。
- 网页版进度保存在浏览器里，与桌宠版相互独立。

## 可选的 MCP Server（默认关闭）

[接入 Claude Desktop、Claude Code 或 Google Antigravity](./docs/MCP-BRIDGE.md) 后，可以查询小冻的状态、喂食、操作房间和收发信件。MCP Server 位于 `mcp-server`，有自己的依赖和测试，由客户端按需启动。普通桌宠的构建和运行都不依赖它。

# OneJelly — MCP for Electron

支持本地 stdio 的客户端可以让小冻外出、开灯、启动番茄钟或读取回信。普通玩家可以跳过本页。桌宠默认不启动桥接，网页版不支持这些工具。

## 1. 安装可选组件

先按[桌宠构建教程](../README.md)安装桌宠依赖。下文命令都在 `onejelly-desktop` 目录执行。MCP 服务需要单独安装一次。

**Windows PowerShell**

```powershell
npm.cmd --prefix .\mcp-server ci --ignore-scripts
npm.cmd --prefix .\mcp-server test
```

**macOS 终端**

```sh
npm --prefix mcp-server ci --ignore-scripts
npm --prefix mcp-server test
```

## 2. 启动桌宠

先彻底退出已打开的桌宠，再任选一种方式启动。只打开第二个实例会把原窗口带到前台，启动参数不会生效。

**Windows PowerShell** 直接从源码运行。

```powershell
npm.cmd start -- --mcp-bridge --mcp-port=0
```

已有便携版时也可以运行下面的命令。

```powershell
.\dist\OneJelly.exe --mcp-bridge --mcp-port=0
```

**macOS 终端** 直接从源码运行。

```sh
npm start -- --mcp-bridge --mcp-port=0
```

如果已将打包好的应用放进「应用程序」，可以直接启动它。应用放在其他位置时请替换路径。

```sh
open "/Applications/OneJelly.app" --args --mcp-bridge --mcp-port=0
```

保持桌宠运行。端口 `0` 表示自动分配本机端口。要恢复普通模式，退出后不带参数重新启动。通过 MCP 让小冻外出不会启动声音监听。

## 3. 选择客户端

客户端会自行启动 Node.js 服务。保留源码目录及其依赖，移动目录后重新生成配置。不要把 HTTP 桥接地址填进 MCP 服务器的 URL 栏。

### Claude Desktop 和 Google Antigravity

```sh
node ./mcp-server/config.js
```

上面的命令在 Windows PowerShell 和 macOS 终端都能运行。它会生成当前电脑的 JSON 配置，包含 Node.js 和服务脚本的绝对路径，以及 Windows 的 `APPDATA` 或 macOS 的 `HOME`。已有其他服务器时，只把 `onejelly` 这一项合并到现有的 `mcpServers` 中。

| 客户端 | 配置位置 |
|---|---|
| [Claude Desktop](https://modelcontextprotocol.io/docs/develop/connect-local-servers) | 打开 Settings → Developer → Edit Config，合并到 `claude_desktop_config.json`，保存并完全退出后重启 Claude。 |
| [Google Antigravity](https://antigravity.google/docs/mcp/) | 在 Plugins → Installed → MCP Servers 选择 Copy Config File Path，打开对应的 `mcp_config.json` 并合并配置。保存后刷新或重启服务器。 |
| Antigravity IDE | 在 Agent 侧栏选择 … → MCP Servers → Manage MCP Servers → View raw config。应用和 IDE 使用同一份全局配置时只需添加一次。 |

使用 Antigravity CLI 时，将相同配置合并到 Windows 的 `%USERPROFILE%\.gemini\config\mcp_config.json` 或 macOS 的 `~/.gemini/config/mcp_config.json`。用 `agy mcp list` 检查 `onejelly` 是否已启用，再在会话中打开 `/mcp` 查看工具。

### Claude Code

在希望启用工具的项目中注册。下面的示例将服务注册到当前桌宠项目的本地配置。

**Windows PowerShell**

```powershell
$nodeExe = (Get-Command node.exe).Source
$server = (Resolve-Path .\mcp-server\server.js).Path
claude mcp add --transport stdio --scope local onejelly -- $nodeExe $server
claude mcp get onejelly
```

**macOS 终端**

```sh
claude mcp add --transport stdio --scope local onejelly -- "$(node -p process.execPath)" "$PWD/mcp-server/server.js"
claude mcp get onejelly
```

切换项目时若也要使用，可将注册命令中的 `--scope local` 换为 `--scope user`。详见 [Claude Code MCP 文档](https://code.claude.com/docs/en/mcp)。

### Codex CLI

**Windows PowerShell**

```powershell
$nodeExe = (Get-Command node.exe).Source
$server = (Resolve-Path .\mcp-server\server.js).Path
codex mcp add onejelly --env "APPDATA=$env:APPDATA" -- $nodeExe $server
codex mcp list
```

**macOS 终端**

```sh
codex mcp add onejelly --env "HOME=$HOME" -- "$(node -p process.execPath)" "$PWD/mcp-server/server.js"
codex mcp list
```

详见 [Codex MCP 文档](https://developers.openai.com/codex/mcp)。

## 4. 验证连接

先对客户端说「调用 onejelly_state，告诉我小冻叫什么、上次什么时候吃饭，先别改动游戏」。再试「打开台灯，启动番茄钟」，观察房间里的变化。

- 能列出工具但出现 `bridge-unavailable` 时，确认桌宠已按第 2 步启动，并且客户端和桌宠使用同一个系统账户和默认数据目录。
- `bridge-request-failed` 表示未收到有效结果。先查询当前状态，避免重复投信或切换开关。
- `pet-unavailable` 或 `cannot-travel` 表示当前游戏状态不满足操作条件。先查询 `stage`、`away`、`canTravel` 和 `pet`。
- 如果客户端找不到服务，确认 Node.js 版本至少为 22.12，重新运行第 1 步的测试并检查配置里的两个绝对路径。

开发者可以用 `node mcp-server/desktop.test.js "/Applications/OneJelly.app"` 或 `node mcp-server/desktop.test.js dist/OneJelly.exe` 验证本机打包结果。测试会打开两次桌宠窗口，先检查默认关闭的行为，再通过本地 MCP 客户端查询状态和切换台灯。测试使用临时存档并关闭声音监听。

## 19 个 MCP 工具

所有工具名都以 `onejelly_` 开头。下表省略此前缀。前两个工具只查询状态。其余操作直接作用于当前游戏，客户端索要授权时请核对动作。

| 工具 | 用途和参数 |
|---|---|
| `state` | 查看小冻、房间和番茄钟。进食和饮水记录是毫秒时间戳，0 表示暂无记录。 |
| `letters` | 查看未读数和可读回信，不签收。 |
| `desk_open`、`desk_recall` | 申请外出或召回。外出后可再查状态确认。 |
| `pet_pat`、`pet_nap`、`pet_wake` | 轻拍、哄睡、叫醒。 |
| `pet_feed` | 传入 `item`，例如 `tomato`、`water`。可选食物见工具参数列表。生鸡蛋 `egg` 会令小冻生病。 |
| `pet_bath` | 用 `start` 控制花洒，省略时切换。小冻在浴缸里才能洗到。 |
| `pet_activity` | `kind` 可选 `read`、`toy`、`draw`。 |
| `pomodoro_start`、`pomodoro_stop`、`pomodoro_toggle` | 开始、停止、切换番茄钟。 |
| `room_set_lamp`、`room_set_music` | 用布尔值 `on` 控制台灯和音乐。 |
| `room_set_blind`、`room_next_picture` | `closed` 为真时合上百叶窗。切换挂画无需参数。 |
| `letter_write` | 每日只能投信一次。可选的 `text` 只用于生成笔迹，最多 200 个 UTF-16 码元。 |
| `letter_read_next` | 签收下一封回信，返回正文并从未读队列中移除。 |

## 桥接 API（供脚本开发者使用）

客户端通过标准输入输出与 [MCP Server](../mcp-server/server.js) 通信。服务每次调用都从 [Electron 的用户数据目录](https://www.electronjs.org/docs/latest/api/app#appgetpathname) 重新读取连接文件，通过 `127.0.0.1` 上的 HTTP 桥接请求游戏执行动作。重启游戏可以更换端口和令牌，无需重新注册工具。

| 系统 | 连接文件 |
|---|---|
| Windows | `%APPDATA%\OneJelly\bridge.json` |
| macOS | `~/Library/Application Support/OneJelly/bridge.json` |

仅指定 `--mcp-bridge` 时使用端口 `18765`，也可用 `--mcp-port` 指定端口。环境变量 `ONEJELLY_MCP_BRIDGE=1`、`ONEJELLY_MCP_PORT` 和 `ONEJELLY_MCP_TOKEN` 分别控制启用、端口和令牌。默认每次启动生成随机令牌，正常退出时清除连接文件。

所有 `/v1/*` 请求都要带上 `Authorization: Bearer <token>` 请求头。动作名使用桥接 API 的写法，例如 MCP 工具 `onejelly_room_set_lamp` 对应 `room.setLamp`。完整列表可从 `/v1/capabilities` 查询。

| 端点 | 方法 | 说明 |
|---|---|---|
| `/health` | `GET` | 存活探测（无需认证，返回版本号与协议标识） |
| `/v1/capabilities` | `GET` | 返回全部受支持端点与动作清单 |
| `/v1/state` | `GET` | 查询小冻状态（名字/性别/颜色/年龄/进食与饮水时间/脏污/生病/外出状态/番茄钟剩余秒数/房间设备状态） |
| `/v1/letters` | `GET` | 查询信件状态（未读数、发件队列数、今日是否已写信、当前可读回信文本） |
| `/v1/action` | `POST` | 执行白名单互动动作，请求体 `{ "action": "<name>", "params": { ... } }` |

### 直接调用桥接（PowerShell）

```powershell
$cfg = Get-Content "$env:APPDATA\OneJelly\bridge.json" -Raw | ConvertFrom-Json
$headers = @{ Authorization = "Bearer $($cfg.token)" }

# 查询状态
Invoke-RestMethod "http://127.0.0.1:$($cfg.port)/v1/state" -Headers $headers

# 查询可用动作
Invoke-RestMethod "http://127.0.0.1:$($cfg.port)/v1/capabilities" -Headers $headers

# 小冻在房间里时喂一个番茄
Invoke-RestMethod "http://127.0.0.1:$($cfg.port)/v1/action" -Method Post -Headers $headers `
  -ContentType 'application/json' -Body '{"action":"pet.feed","params":{"item":"tomato"}}'
```

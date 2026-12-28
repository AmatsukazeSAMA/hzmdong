# OneJelly 本地 MCP 扩展桥接接口（v1）

为方便后续接入外部 **MCP Server**（如 Claude Desktop、Cursor、Antigravity 或直播间 AI 互动脚本），OneJelly 桌面端内置了**默认关闭、按需启用**的本地 HTTP/IPC 扩展桥接接口。

## 安全与隐私设计

- **默认关闭**：普通玩家直接双击 `OneJelly.exe` 时不会监听任何端口，不产生任何额外网络暴露。
- **仅限本机回环**：启用后严格仅绑定 `127.0.0.1`，拒绝非本地 `Host` 及浏览器跨域 `Origin` 请求。
- **每次启动随机 Bearer Token**：所有 `/v1/*` 接口必须携带 `Authorization: Bearer <token>`；应用启动时将连接信息写入 `%APPDATA%\OneJelly\bridge.json`，退出时自动清理。
- **白名单动作**：仅暴露受控的游戏内高阶动作，不暴露任意代码执行、文件系统读写或系统命令。

## 如何启用

通过命令行参数或环境变量启动 `OneJelly.exe`：

```powershell
# 使用默认端口 18765 与自动生成的随机 Token
.\OneJelly.exe --mcp-bridge

# 指定端口与自定义 Token
.\OneJelly.exe --mcp-bridge --mcp-port=18765 --mcp-token=your-local-secret
```

或设置环境变量：
- `ONEJELLY_MCP_BRIDGE=1`
- `ONEJELLY_MCP_PORT=18765`（可选，默认 `18765`）
- `ONEJELLY_MCP_TOKEN=...`（可选，默认自动生成 64 位随机十六进制串）

启用后，外部 MCP Server 可读取 `%APPDATA%\OneJelly\bridge.json` 自动发现端口与 Token：

```json
{
  "protocol": "onejelly-mcp-bridge/v1",
  "host": "127.0.0.1",
  "port": 18765,
  "token": "<64-hex-token>",
  "pid": 12345,
  "version": "2.12.6"
}
```

## API 端点一览

所有 `/v1/*` 请求需带请求头：`Authorization: Bearer <token>`。

| 端点 | 方法 | 说明 |
|---|---|---|
| `/health` | `GET` | 存活探测（无需认证，返回版本号与协议标识） |
| `/v1/capabilities` | `GET` | 返回全部受支持端点与动作清单（可直接映射为 MCP Tools） |
| `/v1/state` | `GET` | 查询小冻状态（名字/性别/颜色/年龄/饥饿与饮水时间/脏污/生病/外出状态/番茄钟剩余秒数/房间设备状态） |
| `/v1/letters` | `GET` | 查询信件状态（未读数、发件队列数、今日是否已写信、当前可读回信文本） |
| `/v1/action` | `POST` | 执行白名单互动动作，请求体 `{ "action": "<name>", "params": { ... } }` |

## 支持的动作清单（`POST /v1/action`）

### 1. 基础互动控制
- `desk.open`：若满足出门条件，将小冻送到透明桌宠窗口
- `desk.recall`：召回小冻回到房间
- `pet.pat`：在房间内轻拍/和小冻打招呼
- `pomodoro.toggle` / `pomodoro.start` / `pomodoro.stop`：切换、启动或停止 25+5 分钟番茄钟
- `room.setLamp`：`{ "on": true | false }` 开关台灯
- `room.setMusic`：`{ "on": true | false }` 开关背景音乐
- `room.setBlind`：`{ "closed": true | false }` 开关百叶窗
- `room.nextPicture`：切换墙上挂画

### 2. 喂食与照顾
- `pet.feed`：`{ "item": "tomato" | "carrot" | "squash" | "toast" | "apple" | "pear" | "milk" | "juice" | "water" | "egg" | ... }` 喂食或喂水
- `pet.bath`：`{ "start": true | false }`（不传则切换）洗澡/开关花洒
- `pet.nap`：哄小冻小睡（进入真实计时小睡，醒来后可触发回信）
- `pet.wake`：唤醒小冻
- `pet.activity`：`{ "kind": "read" | "toy" | "draw" }` 引导小冻看书、玩球或画画

### 3. 信件互动
- `letter.write`：`{ "text": "可选文字种子" }` 投递今日小纸条进入回信队列（每日一次，沿用原版小睡回信机制）
- `letter.readNext`：读取并签收下一封已到达的回信，返回回信正文

## 调用示例（PowerShell）

```powershell
$cfg = Get-Content "$env:APPDATA\OneJelly\bridge.json" -Raw | ConvertFrom-Json
$headers = @{ Authorization = "Bearer $($cfg.token)" }

# 查询状态
Invoke-RestMethod "http://127.0.0.1:$($cfg.port)/v1/state" -Headers $headers

# 发送桌宠外出
Invoke-RestMethod "http://127.0.0.1:$($cfg.port)/v1/action" -Method Post -Headers $headers `
  -ContentType 'application/json' -Body '{"action":"desk.open"}'

# 喂一个番茄
Invoke-RestMethod "http://127.0.0.1:$($cfg.port)/v1/action" -Method Post -Headers $headers `
  -ContentType 'application/json' -Body '{"action":"pet.feed","params":{"item":"tomato"}}'
```

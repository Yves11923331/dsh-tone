# local-tone

文体注入插件。目标版本 DeepSeek V4.1 flash 1017，针对它偏重的「鱼腥味」。

## 结构

| 位置 | 作用 |
|---|---|
| `/root/.dsh/plugins/local-tone/` | 引擎层：`agent/pre-step` 注入 + `/tone` 命令 |
| `/root/.dsh/dsh-go/plugins/local-tone-ui/` | 界面层：dsh-go 的胶囊 / 状态条 / 面板 |
| `/root/.dsh/.local-tone.json` | 配置（热读，改完下一轮生效） |

## 配置

```json
{
  "tone": "off",
  "interval": 10,
  "includeSubagents": false
}
```

- `tone`：`off` / `voice`（配音腔）/ `classical`（文言文翻译腔）/ `mao`（毛选腔）/ `official`（公文腔）
- `interval`：每多少轮重锚一次；`1` 表示每轮都注入
- `includeSubagents`：子代理是否也注入，默认 `false`

## 入口

- **所有环境**：`/tone [off|voice|classical|mao|official]`，不带参数显示当前
- **dsh-go**：点「文体」胶囊打开面板，选文体；面板里可切换子代理是否注入
- 直接改配置文件也可以

## 注入规则

- 只在「切换文体」和「每 interval 轮」时注入，**不是每轮注入**——注入的消息会被写进会话历史，每轮注入会累积
- 每次注入带「覆盖此前所有文体设定」；关闭时注入一次终止句，让旧指令失效
- 位置在上下文末尾
- 只给文体名，不写文体细则；模型自己理解
- 毛选腔额外带一段自检：动态 / 联系 / 立体 + 分清主次矛盾 + 确认后再答
- 子代理默认不注入；面板开关或配置 `includeSubagents: true` 可打开

## 生效方式

profile 配置改动后需要**重启引擎**（App 的「引擎」页）。配置文件本身热读，不用重启。

## 已知限制

- `/tone` 在手机 App 里能否执行，取决客户端是否拦截 `/` 开头的输入；不拦时用胶囊/面板
- 注入消息会留在会话历史里，只在切换和重锚时产生

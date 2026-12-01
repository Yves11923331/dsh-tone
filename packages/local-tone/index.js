// local-tone — 引擎层文体注入
//
// 只在「文体切换」和「每 N 轮重锚」时注入，不做每轮注入：
// 注入的消息会被 agent loop 永久写入会话历史（step() 里 append user/message），
// 每轮注入等于每轮留一条垃圾。降频 + 覆盖语义是当前最干净的折中。
//
// 只给文体名，不写文体细则；唯一例外是毛选腔的方法论自检。
//
// 跨环境入口：/tone 命令（任何客户端都可用）；dsh-go 另有胶囊 / 状态条 / 面板。
// 本文件只依赖 node: 内置模块，不需要手动软链。

import { randomUUID } from "node:crypto"
import { readFileSync, statSync, writeFileSync } from "node:fs"
import { homedir } from "node:os"
import { join } from "node:path"

export const name = "local-tone"

const DSH_HOME = process.env.DSH_HOME || join(homedir(), ".dsh")
const CONFIG_PATH = join(DSH_HOME, ".local-tone.json")

const TONES = {
  voice: "配音腔",
  classical: "文言文翻译腔",
  mao: "毛选腔",
  official: "公文腔",
}

const MAO_RULE =
  "回答前先自检：是否动态地、联系地、立体地看问题？是否分清主要矛盾和次要矛盾？确认无误或修正后，再正式作答。"

const TERMINATE_TEXT = "文体设定结束，恢复正常表达。（忽略此前所有文体设定）"
const OVERRIDE = "（覆盖此前所有文体设定）"

const DEFAULT_INTERVAL = 10
const MAX_INTERVAL = 100
const USAGE = "用法：/tone [off|voice|classical|mao|official]；不带参数显示当前文体（全局生效）"

let cached = { mtime: -1, size: -1, config: { tone: "off", interval: DEFAULT_INTERVAL } }

function readConfig() {
  try {
    const stat = statSync(CONFIG_PATH)
    if (stat.mtimeMs === cached.mtime && stat.size === cached.size) return cached.config
    const raw = JSON.parse(readFileSync(CONFIG_PATH, "utf8"))
    const tone = typeof raw.tone === "string" && Object.hasOwn(TONES, raw.tone) ? raw.tone : "off"
    const interval =
      Number.isInteger(raw.interval) && raw.interval > 0
        ? Math.min(raw.interval, MAX_INTERVAL)
        : DEFAULT_INTERVAL
    const includeSubagents = raw.includeSubagents === true
    cached = {
      mtime: stat.mtimeMs,
      size: stat.size,
      config: { tone, interval, includeSubagents },
    }
    return cached.config
  } catch {
    cached = {
      mtime: -1,
      size: -1,
      config: { tone: "off", interval: DEFAULT_INTERVAL, includeSubagents: false },
    }
    return cached.config
  }
}

function writeTone(tone) {
  try {
    let raw = {}
    try {
      raw = JSON.parse(readFileSync(CONFIG_PATH, "utf8"))
    } catch {
      raw = {}
    }
    raw.tone = tone
    writeFileSync(CONFIG_PATH, JSON.stringify(raw, null, 2) + "\n")
    cached = { mtime: -1, size: -1, config: cached.config }
    return true
  } catch {
    return false
  }
}

function injectText(tone, mode) {
  const label = TONES[tone]
  const head =
    mode === "switch"
      ? `当前文体是「${label}」。${OVERRIDE}`
      : `重申：当前文体是「${label}」。${OVERRIDE}`
  const lines = [head]
  if (tone === "mao") lines.push(MAO_RULE)
  return lines.join("\n")
}

// session 对象在一个会话内稳定，WeakMap 随会话回收，不会胀。
const sessionState = new WeakMap()

// 重启后 WeakMap 是空的：倒扫会话日志，从注入消息自带的 source.tone 恢复
// 上一次的文体状态。全扫而不是固定窗口——工具密集的回合几十条事件，
// 窗口一小就会在「重启后过一阵再关」时找不到、关闭再次失效。
// 老版本注入的消息没有 source.tone，返回 "unknown"：off 时照样补发终止句。
function rebuildState(session) {
  const log = session?.log
  if (!Array.isArray(log)) return { tone: null, turn: null }
  for (let i = log.length - 1; i >= 0; i--) {
    const event = log[i]
    if (event?.type === "user/message" && event.data?.source?.kind === name) {
      const tone = event.data.source.tone
      return { tone: typeof tone === "string" ? tone : "unknown", turn: null }
    }
  }
  return { tone: null, turn: null }
}

function stateFor(session) {
  if (session == null || typeof session !== "object") return null
  let state = sessionState.get(session)
  if (state === undefined) {
    state = rebuildState(session)
    sessionState.set(session, state)
  }
  return state
}

function withInjection(decision, text, tone) {
  return {
    ...decision,
    messages: [
      ...decision.messages,
      {
        id: randomUUID(),
        role: "user",
        content: [{ type: "text", text }],
        source: { kind: name, form: "snapshot", sections: [{ name, text }], tone },
      },
    ],
  }
}

function toneLabel(tone) {
  return tone === "off" ? "关闭" : (TONES[tone] ?? tone)
}

export function apply(ctx) {
  ctx.on(
    "agent/pre-step",
    async ({ agent, turn, signal }, next) => {
      const decision = await next()
      if (decision.kind === "reject" || signal?.aborted) return decision
      if (decision.messages.length === 0) return decision

      const { tone, interval, includeSubagents } = readConfig()
      // 子代理默认不注入，开关打开才注入。
      if (!includeSubagents && agent?.session?.header?.parentSession !== undefined) return decision

      const state = stateFor(agent?.session)
      if (state === null) return decision

      // 关闭：只在「从某个文体切到关闭」的那一刻注入一次终止句。
      if (tone === "off") {
        if (state.tone != null && state.tone !== "off") {
          state.tone = "off"
          state.turn = Number.isFinite(turn) ? turn : null
          return withInjection(decision, TERMINATE_TEXT, "off")
        }
        return decision
      }

      const current = Number.isFinite(turn) ? turn : 0
      const changed = state.tone !== tone
      const due = state.turn == null || current - state.turn >= interval
      if (!changed && !due) return decision

      state.tone = tone
      state.turn = current
      return withInjection(decision, injectText(tone, changed ? "switch" : "repeat"), tone)
    },
    { prepend: true },
  )

  // 跨环境入口：有 commands 服务就注册 /tone（Web / 桌面 / TUI 通用）。
  ctx.inject(["commands"], (ctx) => {
    ctx.commands.register({
      definitionId: "local-tone",
      name: "tone",
      description: "切换回答文体（全局生效）：配音腔 / 文言文翻译腔 / 毛选腔 / 公文腔",
      input: { hint: "[off|voice|classical|mao|official]" },
      handler: (invocation) => {
        const raw = String(invocation.rawInput ?? "").trim().toLowerCase()
        const { tone } = readConfig()

        if (raw === "") {
          return {
            kind: "success",
            text: `当前文体：${toneLabel(tone)}（全局生效）\n${USAGE}`,
          }
        }

        const value = raw === "off" ? "off" : raw
        if (value !== "off" && !Object.hasOwn(TONES, value)) {
          return { kind: "error", text: `未知文体：${raw}\n${USAGE}` }
        }
        if (!writeTone(value)) {
          return { kind: "error", text: "写不进配置文件 .local-tone.json" }
        }
        return { kind: "success", text: `已切换到：${toneLabel(value)}（全局生效）` }
      },
    })
  })
}

// local-tone-ui — dsh-go 的「文体」入口
//
// 点胶囊直接打开面板，面板里选文体、选子代理是否注入。
// 只做界面与配置读写；真正的注入在引擎层插件 local-tone 里。

import { readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

export const name = 'local-tone-ui'

const DSH_HOME = process.env.DSH_HOME || join(homedir(), '.dsh')
const CONFIG_PATH = join(DSH_HOME, '.local-tone.json')

const ORDER = ['off', 'voice', 'classical', 'mao', 'official']
const LABEL = {
  off: '关闭',
  voice: '配音腔',
  classical: '文言文翻译腔',
  mao: '毛选腔',
  official: '公文腔',
}
const LABEL_EN = {
  off: 'Off',
  voice: 'Dubbing',
  classical: 'Classical translation',
  mao: 'Maoist',
  official: 'Officialese',
}

function readRaw() {
  try {
    return JSON.parse(readFileSync(CONFIG_PATH, 'utf8'))
  } catch {
    return {}
  }
}

function readConfig() {
  const raw = readRaw()
  const tone = ORDER.includes(raw.tone) ? raw.tone : 'off'
  const interval =
    Number.isInteger(raw.interval) && raw.interval > 0 ? Math.min(raw.interval, 100) : 10
  return { tone, interval, includeSubagents: raw.includeSubagents === true }
}

function writeField(patch) {
  try {
    const raw = { ...readRaw(), ...patch }
    writeFileSync(CONFIG_PATH, JSON.stringify(raw, null, 2) + '\n')
    return true
  } catch {
    return false
  }
}

export function apply(ctx) {
  ctx.inject(['dshGo'], (ctx) => {
    // 胶囊：直接开面板，不再循环切换。
    ctx.dshGo.on('open', () => ({ open: 'panel:tone' }))

    ctx.dshGo.panel('tone', {
      view: (scope, caps) => {
        const en = String(caps?.locale).startsWith('en')
        return {
          type: 'stack',
          title: en ? 'Tone' : '文体',
          children: [
            {
              type: 'keyValue',
              items: [[en ? 'Current' : '当前', { $: 'data.current' }]],
            },
            {
              type: 'options',
              id: 'pick',
              options: ORDER.map((value) => ({
                label: en ? LABEL_EN[value] : LABEL[value],
                value,
              })),
              selected: { $: 'data.tone' },
            },
            {
              type: 'keyValue',
              items: [[en ? 'Subagents' : '子代理', { $: 'data.subagents' }]],
            },
            {
              type: 'options',
              id: 'subagents',
              options: [
                { label: en ? 'Inject' : '注入', value: 'on' },
                { label: en ? 'Skip' : '不注入', value: 'off' },
              ],
              selected: { $: 'data.subagentsOn' },
            },
            {
              type: 'text',
              text: en
                ? 'Picked tone applies from the next turn; subagent switch takes effect immediately.'
                : '文体下一轮生效；子代理开关立即生效。',
              tone: 'muted',
            },
          ],
        }
      },
      data: (scope, emit) => {
        const push = () => {
          const { tone, includeSubagents } = readConfig()
          emit({
            tone,
            current: LABEL[tone],
            subagents: includeSubagents ? '注入' : '不注入',
            subagentsOn: includeSubagents ? 'on' : 'off',
          })
        }
        push()
        const timer = setInterval(push, 3000)
        return () => clearInterval(timer)
      },
      actions: {
        pick: (scope, event) => {
          const value = event.value?.value ?? event.value
          if (!ORDER.includes(value)) return { toast: '未知文体' }
          if (!writeField({ tone: value })) return { toast: '写不进配置' }
          return { patch: { tone: value, current: LABEL[value] } }
        },
        subagents: (scope, event) => {
          const value = event.value?.value ?? event.value
          const on = value === 'on'
          if (!writeField({ includeSubagents: on })) return { toast: '写不进配置' }
          return {
            patch: { subagents: on ? '注入' : '不注入', subagentsOn: on ? 'on' : 'off' },
          }
        },
      },
    })
  })
}

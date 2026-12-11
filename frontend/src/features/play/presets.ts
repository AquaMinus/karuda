import { defaultRoomConfig, type RoomConfig } from './roomConfig'

/** 一个前端常量预设：标签 + 一句话说明 + 1v1 建房配置 */
export interface RoomPreset {
  key: string
  label: string
  desc: string
  config: RoomConfig
}

/** 三个 1v1 传统歌牌预设（均固定 mode: 'duel'） */
export const PRESETS: RoomPreset[] = [
  {
    key: 'duel',
    label: '传统歌牌 1v1',
    desc: '50牌(8-9-8) · 15s/首 · 对方倒置',
    config: { ...defaultRoomConfig, mode: 'duel', duelTotalCards: 50, duelRoundTime: 15, duelArrangeTime: 15 },
  },
  {
    key: 'blitz',
    label: '疾速决斗 1v1',
    desc: '50牌(8-9-8) · 10s/首 · 10s快速备战',
    config: { ...defaultRoomConfig, mode: 'duel', duelTotalCards: 50, duelRoundTime: 10, duelArrangeTime: 10 },
  },
  {
    key: 'blind',
    label: '盲区试炼 1v1',
    desc: '50牌 · 模糊遮罩 · 随机起播',
    config: { ...defaultRoomConfig, mode: 'duel', duelTotalCards: 50, duelRoundTime: 20, maskEnabled: true, randomStart: true },
  },
]

export function matchPreset(config: RoomConfig): RoomPreset | undefined {
  return PRESETS.find(p =>
    (Object.keys(p.config) as (keyof RoomConfig)[]).every(k => p.config[k] === config[k]),
  )
}

const CUSTOM_PRESETS_KEY = 'karuta_custom_presets'

export interface CustomPreset extends RoomPreset {
  createdAt: number
}

export function loadCustomPresets(): CustomPreset[] {
  try {
    const raw = localStorage.getItem(CUSTOM_PRESETS_KEY)
    const list = raw ? (JSON.parse(raw) as CustomPreset[]) : []
    return Array.isArray(list) ? list.filter(p => p?.config?.mode === 'duel') : []
  } catch {
    return []
  }
}

export function saveCustomPreset(label: string, config: RoomConfig): CustomPreset[] {
  const preset: CustomPreset = {
    key: `custom-${Date.now()}`,
    label: label.trim().slice(0, 20),
    desc: `1v1 · ${config.duelTotalCards}牌 · ${config.duelRoundTime}s/首`,
    config: { ...config, mode: 'duel' },
    createdAt: Date.now(),
  }
  const next = [preset, ...loadCustomPresets()].slice(0, 12)
  try {
    localStorage.setItem(CUSTOM_PRESETS_KEY, JSON.stringify(next))
  } catch { /* ignore */ }
  return next
}

export function removeCustomPreset(key: string): CustomPreset[] {
  const next = loadCustomPresets().filter(p => p.key !== key)
  try {
    localStorage.setItem(CUSTOM_PRESETS_KEY, JSON.stringify(next))
  } catch { /* ignore */ }
  return next
}

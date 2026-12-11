import { describe, it, expect } from 'vitest'
import { PRESETS, matchPreset } from './presets'
import { defaultRoomConfig } from './roomConfig'

describe('1v1 预设模板', () => {
  it('三个 1v1 预设齐全且全部为 duel 模式', () => {
    expect(PRESETS.map(p => p.key)).toEqual(['duel', 'blitz', 'blind'])
    expect(PRESETS.every(p => p.config.mode === 'duel')).toBe(true)
    expect(PRESETS[0].config.duelTotalCards).toBe(50)
  })

  it('疾速 1v1 模板：10s/首 + 10s 排阵', () => {
    const b = PRESETS.find(p => p.key === 'blitz')!
    expect(b.config.duelRoundTime).toBe(10)
    expect(b.config.duelArrangeTime).toBe(10)
  })

  it('盲区试炼模板：开启模糊遮罩与随机片段', () => {
    const m = PRESETS.find(p => p.key === 'blind')!
    expect(m.config.maskEnabled).toBe(true)
    expect(m.config.randomStart).toBe(true)
  })
})

describe('matchPreset 值反查', () => {
  it('默认配置命中「传统歌牌 1v1」', () => {
    expect(matchPreset(defaultRoomConfig)?.key).toBe('duel')
  })

  it('非模板组合返回 undefined', () => {
    expect(matchPreset({ ...defaultRoomConfig, duelRoundTime: 45 })).toBeUndefined()
  })
})

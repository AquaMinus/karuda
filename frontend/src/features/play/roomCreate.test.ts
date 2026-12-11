import { describe, it, expect, vi, beforeEach } from 'vitest'
import { createRoomFromConfig, readLastConfig, writeLastConfig, inviteLink } from './roomCreate'
import { defaultRoomConfig, type RoomConfig } from './roomConfig'
import { api } from '../../api/client'

vi.mock('../../api/client', () => ({
  api: { rooms: { create: vi.fn(() => Promise.resolve({ id: 7 })) } },
}))

beforeEach(() => {
  vi.clearAllMocks()
  const store = new Map<string, string>()
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
  })
  vi.stubGlobal('window', { location: { origin: 'https://karuta.example' } })
})

describe('createRoomFromConfig 1v1 参数映射', () => {
  it('默认传统 1v1：传递 50 牌与 duel 配置', async () => {
    const config: RoomConfig = {
      ...defaultRoomConfig,
      duelTotalCards: 50,
      duelFlip: true,
      duelRequeue: false,
      duelMaxRounds: 40,
      duelRoundTime: 20,
      duelArrangeTime: 30,
      maskEnabled: true,
      maskDifficulty: 'hard',
      randomStart: true,
      randomStartMax: 45,
      isPrivate: true,
    }
    await createRoomFromConfig(55, config)
    expect(api.rooms.create).toHaveBeenCalledWith({
      deck_id: 55,
      interval_sec: 5,
      mode: 'duel',
      mask_enabled: true,
      mask_difficulty: 'hard',
      penalty_wrong: false,
      penalty_slow: false,
      shuffle_remaining: 0,
      random_start: true,
      random_start_max: 45,
      penalty_last: 0,
      training: false,
      min_play_time: 0,
      multi_audio_mode: 'once',
      is_private: true,
      max_players: 8,
      duel: {
        total_cards: 50,
        flip: true,
        requeue: false,
        max_rounds: 40,
        round_time: 20,
        grab_chances: 1,
        arrange_time: 30,
        card_display: 'image_only',
      },
    })
  })
})

describe('last-config 持久化容错', () => {
  it('写后可读回并强制规范为 duel 模式', () => {
    writeLastConfig({ ...defaultRoomConfig, duelRoundTime: 25 })
    const loaded = readLastConfig()
    expect(loaded?.mode).toBe('duel')
    expect(loaded?.duelRoundTime).toBe(25)
  })

  it('无记录或损坏 JSON 返回 null', () => {
    expect(readLastConfig()).toBeNull()
    localStorage.setItem('karuta_last_room_config', '{broken')
    expect(readLastConfig()).toBeNull()
  })
})

describe('inviteLink', () => {
  it('拼接 origin 与邀请码', () => {
    expect(inviteLink('ABC123')).toBe('https://karuta.example/rooms/join?code=ABC123')
  })
})

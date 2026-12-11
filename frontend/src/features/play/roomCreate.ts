import { api } from '../../api/client'
import type { Room } from '../../api/types'
import { defaultRoomConfig, type RoomConfig } from './roomConfig'

const LAST_CONFIG_KEY = 'karuta_last_room_config'

/**
 * 按 1v1 建房配置组装参数创建房间。
 */
export function createRoomFromConfig(deckId: number, config: RoomConfig): Promise<Room> {
  return api.rooms.create({
    deck_id: deckId,
    interval_sec: 5,
    mode: 'duel',
    mask_enabled: config.maskEnabled,
    mask_difficulty: config.maskDifficulty,
    penalty_wrong: false,
    penalty_slow: false,
    shuffle_remaining: 0,
    random_start: config.randomStart,
    random_start_max: config.randomStartMax,
    penalty_last: 0,
    training: false,
    min_play_time: 0,
    multi_audio_mode: 'once',
    is_private: config.isPrivate,
    max_players: 8,
    duel: {
      total_cards: config.duelTotalCards,
      flip: config.duelFlip,
      requeue: config.duelRequeue,
      max_rounds: config.duelMaxRounds,
      round_time: config.duelRoundTime,
      grab_chances: 1,
      arrange_time: config.duelArrangeTime,
      card_display: config.duelCardDisplay,
    },
  })
}

export function readLastConfig(): RoomConfig | null {
  try {
    const raw = localStorage.getItem(LAST_CONFIG_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as Partial<RoomConfig>
    if (!parsed || typeof parsed !== 'object') return null
    return {
      ...defaultRoomConfig,
      ...parsed,
      mode: 'duel',
    }
  } catch {
    return null
  }
}

export function writeLastConfig(config: RoomConfig): void {
  try {
    localStorage.setItem(LAST_CONFIG_KEY, JSON.stringify({ ...config, mode: 'duel' }))
  } catch {
    /* ignore */
  }
}

export function inviteLink(code: string): string {
  return `${window.location.origin}/rooms/join?code=${code}`
}

import { describe, it, expect } from 'vitest'
import { roomReducer, createInitialRoomState } from './roomReducer'

const duelRoom = { id: 42, code: 'ABC', host_id: 1, status: 'reading', mode: 'duel', interval_sec: 5, duel_round_time: 15 } as never

describe('roomReducer 1v1 状态机', () => {
  it('init 正确识别席位选手为非旁观者', () => {
    const s = roomReducer(createInitialRoomState(), {
      type: 'init',
      userId: 1,
      state: {
        room: duelRoom,
        players: [{ user_id: 1, username: 'p1', role: 'duel_p1', score: 0, online: true, room_id: 42 }] as never,
        cards: [{ id: 10 }, { id: 11 }] as never,
        remaining_count: 2,
      },
    })
    expect(s.loading).toBe(false)
    expect(s.status).toBe('reading')
    expect(s.isSpectator).toBe(false)
    expect(s.totalCardCount).toBe(2)
  })

  it('init 检测非席位访客在开局后为旁观者', () => {
    const s = roomReducer(createInitialRoomState(), {
      type: 'init',
      userId: 99,
      state: {
        room: duelRoom,
        players: [{ user_id: 1, username: 'p1', role: 'duel_p1', score: 0, online: true, room_id: 42 }] as never,
        cards: [],
        remaining_count: 0,
      },
    })
    expect(s.isSpectator).toBe(true)
  })

  it('支持暂停、恢复与终局迁移', () => {
    let s = createInitialRoomState()
    s = roomReducer(s, { type: 'set_paused', paused: true })
    expect(s.isPaused).toBe(true)
    expect(s.status).toBe('paused')

    s = roomReducer(s, { type: 'set_paused', paused: false })
    expect(s.isPaused).toBe(false)
    expect(s.status).toBe('reading')

    s = roomReducer(s, { type: 'game_over', results: [] })
    expect(s.status).toBe('end')
  })
})

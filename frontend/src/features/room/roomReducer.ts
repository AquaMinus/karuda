import type { Card, RoomState, RoomPlayer } from '../../api/types'
import type { GameResult } from './types'

export interface RoomGameState {
  roomState: RoomState | null
  loading: boolean
  error: string | null
  errorCode: string | null
  status: string
  players: RoomPlayer[]
  cards: Card[]
  isPaused: boolean
  isSpectator: boolean
  countdown: number | null
  gameResults: GameResult[] | null
  totalCardCount: number
}

export function createInitialRoomState(): RoomGameState {
  return {
    roomState: null,
    loading: true,
    error: null,
    errorCode: null,
    status: 'waiting',
    players: [],
    cards: [],
    isPaused: false,
    isSpectator: false,
    countdown: null,
    gameResults: null,
    totalCardCount: 0,
  }
}

export type RoomAction =
  | { type: 'init'; state: RoomState; userId: number }
  | { type: 'load_error'; message: string; code?: string }
  | { type: 'room_state'; state: RoomState }
  | { type: 'set_countdown'; count: number }
  | { type: 'clear_countdown' }
  | { type: 'game_over'; results: GameResult[] }
  | { type: 'set_paused'; paused: boolean }
  | { type: 'player_joined'; roomId: number; userId: number; username: string; avatarUrl?: string; role?: string }
  | { type: 'player_offline'; userId: number }
  | { type: 'remove_player'; userId: number }
  | { type: 'set_online'; userId: number; online: boolean }
  | { type: 'set_player_role'; userId: number; role: string }
  | { type: 'set_spectator'; value: boolean }
  | { type: 'debug_end'; results: GameResult[] }

export function roomReducer(state: RoomGameState, action: RoomAction): RoomGameState {
  switch (action.type) {
    case 'init': {
      const rs = action.state
      const cards = rs.cards ?? []
      const me = (rs.players ?? []).find(p => p.user_id === action.userId)
      const isSpectator = rs.room.status !== 'waiting' && me?.role !== 'duel_p1' && me?.role !== 'duel_p2'
      return {
        ...state,
        roomState: rs,
        loading: false,
        error: null,
        errorCode: null,
        status: rs.room.status,
        players: rs.players ?? [],
        cards,
        isPaused: rs.room.status === 'paused',
        isSpectator,
        totalCardCount: cards.length,
      }
    }
    case 'load_error':
      return { ...state, loading: false, error: action.message, errorCode: action.code ?? null }
    case 'room_state': {
      const rs = action.state
      return {
        ...state,
        roomState: rs,
        status: rs.room.status,
        players: rs.players ?? state.players,
        cards: rs.cards ?? state.cards,
        isPaused: rs.room.status === 'paused',
      }
    }
    case 'set_countdown':
      return { ...state, countdown: action.count }
    case 'clear_countdown':
      return { ...state, countdown: null }
    case 'game_over':
      return { ...state, status: 'end', gameResults: action.results }
    case 'set_paused':
      return {
        ...state,
        isPaused: action.paused,
        status: action.paused ? 'paused' : 'reading',
      }
    case 'player_joined': {
      const existed = state.players.some(p => p.user_id === action.userId)
      if (existed) {
        return {
          ...state,
          players: state.players.map(p =>
            p.user_id === action.userId
              ? { ...p, online: true, role: action.role ?? p.role }
              : p,
          ),
        }
      }
      return {
        ...state,
        players: [
          ...state.players,
          {
            room_id: action.roomId,
            user_id: action.userId,
            username: action.username,
            avatar_url: action.avatarUrl,
            role: action.role ?? 'player',
            score: 0,
            online: true,
          },
        ],
      }
    }
    case 'player_offline':
      return {
        ...state,
        players: state.players.map(p => (p.user_id === action.userId ? { ...p, online: false } : p)),
      }
    case 'remove_player':
      return { ...state, players: state.players.filter(p => p.user_id !== action.userId) }
    case 'set_online':
      return {
        ...state,
        players: state.players.map(p => (p.user_id === action.userId ? { ...p, online: action.online } : p)),
      }
    case 'set_player_role':
      return {
        ...state,
        players: state.players.map(p => (p.user_id === action.userId ? { ...p, role: action.role } : p)),
      }
    case 'set_spectator':
      return { ...state, isSpectator: action.value }
    case 'debug_end':
      return { ...state, status: 'end', gameResults: action.results }
    default:
      return state
  }
}

// WebSocket 事件与《经典 1v1 动漫歌留多 v2》状态协议集中定义（全部严格使用 snake_case）

import type { Card, CardMask, Room } from './types'

export interface SwipeVec {
  x: number
  z: number
}

export type PointerInputType = 'mouse' | 'touch'

export type CardDisplayMode = 'image_only' | 'image_text'

export type Karuta3DPhase =
  | 'arranging'
  | 'countdown'
  | 'duel'
  | 'verdict_reveal'
  | 'send_pick'
  | 'send_flight'
  | 'post_adjust'
  | 'next_prep'
  | 'ended'

export interface Karuta3DCard {
  id: number
  display_text: string
  series?: string
  cover_url: string
  slot_index: number
  mask?: CardMask | null
}

export interface Karuta3DPlayerSnapshot {
  user_id: number
  username: string
  cards: Karuta3DCard[]
  card_count: number
  ready: boolean
  hits: number
  fouls: number
  fastest_ms: number
}

export interface Karuta3DMatchSnapshot {
  room_id: number
  phase: Karuta3DPhase
  deck_size: number
  card_display_mode?: CardDisplayMode
  countdown_sec: number
  track_num: number
  round_time: number
  arena_w: number
  arena_h: number
  card_w: number
  card_h: number
  grid_rows: number
  grid_cols: number
  max_swipe_distance_cm: number
  swipe_cooldown_ms: number
  bot_user_id: number
  bot_difficulty: 'easy' | 'normal' | 'hard'
  player1: Karuta3DPlayerSnapshot
  player2: Karuta3DPlayerSnapshot
  pending_send_from_id: number
  pending_send_count: number
  adjust_pending_ids?: number[]
  adjust_ends_at_ms?: number
}

export interface Karuta3DTrackPreload {
  track_index: number
  audio_url: string
  start_ratio: number
}

export interface Karuta3DMissedTrack {
  track_num: number
  card_id: number
  reveal_title: string
  reveal_work: string
}

export interface Karuta3DTrackResolution {
  type: 'karuta3d_track_resolution'
  track_num: number
  branch_code: string
  is_karafuda: boolean
  is_mirror: boolean
  reveal_title: string
  reveal_work: string
  target_card_id: number
  target_zone: 'p1' | 'p2' | 'karafuda' | 'mirror'
  winner_user_id: number
  win_margin_ms: number
  loser_reaction_ms: number
  hit_dir: SwipeVec
  removed_card_ids: number[]
  send_from_user_id: number
  send_to_user_id: number
  send_count: number
  send_reason: string
  p1_hit_status: 'none' | 'hit' | 'foul'
  p2_hit_status: 'none' | 'hit' | 'foul'
  p1_count: number
  p2_count: number
  p1_cards: Karuta3DCard[]
  p2_cards: Karuta3DCard[]
}

export interface Karuta3DSendPrompt {
  type: 'karuta3d_send_prompt'
  from_user_id: number
  to_user_id: number
  remaining_count: number
  reason: string
  timeout_ms: number
  selectable_card_ids: number[]
  receiver_full: boolean
}

export interface Karuta3DSendFlight {
  type: 'karuta3d_send_flight'
  from_user_id: number
  to_user_id: number
  card_id: number
  to_slot: number
  card?: Karuta3DCard
  discarded_overflow: boolean
  remaining_count: number
  p1_count: number
  p2_count: number
}

export interface Karuta3DGameOver {
  type: 'karuta3d_game_over'
  reason: string
  winner_id: number
  winner_username: string
  tracks_played: number
  p1_stats: Karuta3DPlayerSnapshot
  p2_stats: Karuta3DPlayerSnapshot
  p1_grabbed_cards: Karuta3DCard[]
  p2_grabbed_cards: Karuta3DCard[]
  p1_remaining: Karuta3DCard[]
  p2_remaining: Karuta3DCard[]
  missed_tracks: Karuta3DMissedTrack[]
}

export interface Karuta3DTrailPoint {
  x: number
  z: number
  t_ms: number
}

// 兼容类型别名供外部组件复用
export type DuelCard = Karuta3DCard
export type DuelPlayerState = Karuta3DPlayerSnapshot
export type DuelState = Karuta3DMatchSnapshot

export interface RoomPlayer {
  room_id: number
  user_id: number
  username: string
  avatar_url?: string
  role: string
  score: number
  online: boolean
}

export interface GrabbedCardInfo {
  card_id: number
  winner_id: number | null
  winner_name: string
  hint_text?: string
}

export interface RoomState {
  room: Room
  players: RoomPlayer[]
  cards?: Card[]
  grabbed_cards?: GrabbedCardInfo[]
  current_card?: Card | null
  remaining_count: number
  bot_difficulty?: 'easy' | 'normal' | 'hard'
}

export type WSEvent =
  | { type: 'room_state'; data: RoomState }
  | { type: 'paused' }
  | { type: 'resumed' }
  | { type: 'player_joined'; user_id: number; username: string; avatar_url?: string; role?: string }
  | { type: 'player_offline'; user_id: number }
  | { type: 'chat_message'; user_id: number; username: string; role: string; text: string }
  | { type: 'egg_throw'; from_id: number; from_name: string; target_id: number; target_name: string }
  | { type: 'room_closed' }
  | { type: 'kicked'; message: string }
  // 席位事件（只读兼容等候室）
  | { type: 'seat_update'; seat1: { user_id: number; username: string } | null; seat2: { user_id: number; username: string } | null }
  | { type: 'seat_kicked' }
  // 成就解锁推送
  | { type: 'achievement_unlocked'; achievements: Array<{ key: string; title: string; icon: string }> }
  // —— 经典 1v1 动漫歌留多 v2 (karuta3d) 专属 snake_case 协议 ——
  | { type: 'karuta3d_state'; data: Karuta3DMatchSnapshot }
  | {
      type: 'karuta3d_arrange_update'
      deck_size: number
      card_display_mode?: CardDisplayMode
      p1_cards: Karuta3DCard[]
      p2_cards: Karuta3DCard[]
      p1_ready: boolean
      p2_ready: boolean
    }
  | { type: 'karuta3d_countdown'; seconds_left: number; preload_tracks: Karuta3DTrackPreload[] }
  | {
      type: 'karuta3d_track_start'
      track_num: number
      audio_url: string
      round_time: number
      server_now_ms: number
      ends_at_ms: number
      start_ratio: number
    }
  | Karuta3DTrackResolution
  | Karuta3DSendPrompt
  | Karuta3DSendFlight
  | { type: 'karuta3d_phase_change'; phase: Karuta3DPhase; track_num: number }
  | {
      type: 'karuta3d_adjust_start'
      track_num: number
      pending_user_ids: number[]
      timeout_ms: number
      ends_at_ms: number
    }
  | { type: 'karuta3d_adjust_update'; pending_user_ids: number[] }
  | Karuta3DGameOver
  | { type: 'karuta3d_opponent_hover'; user_id: number; x: number; z: number; active: boolean; input_type?: PointerInputType }
  | {
      type: 'karuta3d_opponent_swipe'
      user_id: number
      committed_zone: string
      points: Karuta3DTrailPoint[]
      speed_cm_s: number
      is_end: boolean
      input_type?: PointerInputType
    }

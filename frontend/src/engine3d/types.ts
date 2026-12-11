import type { CardDisplayMode, CardMask, PointerInputType } from '../api/types'
import type { BoardZone } from './arena3x16'

export type { PointerInputType }

export interface Card3DInput {
  id: number
  displayText: string
  series: string
  coverUrl: string
  slotIndex: number
  mask?: CardMask | null
}

export type ArenaPhase =
  | 'arranging'
  | 'countdown'
  | 'duel'
  | 'verdict_reveal'
  | 'send_pick'
  | 'send_flight'
  | 'post_adjust'
  | 'next_prep'
  | 'ended'

export type CameraMode = 'arena' | 'top'

export interface TrailSkinConfig {
  id: string
  coreColor: number
  glowColor: number
  coreOpacity?: number
  glowOpacity?: number
  swipeGlowHalf?: number
  swipeCoreHalf?: number
  swipeGlowOpacity?: number
  swipeCoreOpacity?: number
  swipeMaxAgeMs?: number
}

export interface CursorTelemetry {
  visible: boolean
  clientX: number
  clientY: number
  swiping: boolean
  angleRad: number
}

export interface SwipeContactEvent {
  card_id: number
  touch_zone: BoardZone
  dir_x: number
  dir_z: number
  client_elapsed_ms: number
}

export interface HoverReportEvent {
  x: number
  z: number
  active: boolean
  input_type?: PointerInputType
}

export interface TrailPointInput {
  x: number
  z: number
  t_ms: number
}

export interface SwipeTrailReportEvent {
  committed_zone: string
  points: TrailPointInput[]
  speed_cm_s: number
  is_end: boolean
  input_type?: PointerInputType
}

export interface OpponentHoverInput {
  x: number
  z: number
  active: boolean
  input_type?: PointerInputType
}

export interface OpponentSwipeInput {
  committed_zone: string
  points: TrailPointInput[]
  speed_cm_s: number
  is_end: boolean
  input_type?: PointerInputType
}

export interface SafeAreaInsets {
  top: number
  right: number
  bottom: number
  left: number
}

export interface BoardPhysicsConfig {
  maxSwipeDistanceCm?: number
  swipeCooldownMs?: number
  arrangeLocked?: boolean
  auditionEnabled?: boolean
  cardDisplayMode?: CardDisplayMode
  cameraZoomPct?: number
  cameraPitchDeg?: number
  focusSelf?: boolean
  safeInsets?: SafeAreaInsets
}

export interface BoardControllerCallbacks {
  onArrangeMove?: (fromSlot: number, toSlot: number) => void
  onArrangeCardPreview?: (card: Card3DInput) => void
  onSwipeContact?: (event: SwipeContactEvent) => void
  onSwipeTrail?: (event: SwipeTrailReportEvent) => void
  onPointerHover?: (event: HoverReportEvent) => void
  onSendCardPick?: (cardId: number) => void
  onCursorChange?: (cursor: CursorTelemetry) => void
  onAudioInteraction?: () => void
  onSnapFeedback?: () => void
  onWhooshFeedback?: () => void
  onSlapFeedback?: () => void
}

export interface BoardControllerOptions {
  container: HTMLElement
  callbacks?: BoardControllerCallbacks
  physicsConfig?: BoardPhysicsConfig
}

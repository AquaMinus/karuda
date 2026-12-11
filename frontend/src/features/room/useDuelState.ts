import { useCallback, useRef, useState } from 'react'
import type {
  Karuta3DCard,
  Karuta3DMatchSnapshot,
  Karuta3DMissedTrack,
  Karuta3DPhase,
  Karuta3DPlayerSnapshot,
  Karuta3DSendFlight,
  Karuta3DSendPrompt,
  Karuta3DTrackResolution,
} from '../../api/types'
import type { OpponentHoverInput, OpponentSwipeInput } from '../../engine3d/types'

interface DuelSeats {
  seat1: { user_id: number; username: string } | null
  seat2: { user_id: number; username: string } | null
}

export interface DuelEndData {
  winner: string
  winnerId: number
  isTie: boolean
  rounds: number
  p1: { id: number; username: string; grabbed: Karuta3DCard[]; remaining: Karuta3DCard[]; stats?: Karuta3DPlayerSnapshot }
  p2: { id: number; username: string; grabbed: Karuta3DCard[]; remaining: Karuta3DCard[]; stats?: Karuta3DPlayerSnapshot }
  missedTracks?: Karuta3DMissedTrack[]
}

export interface TrackStartState {
  track_num: number
  audio_url: string
  round_time: number
  ends_at_ms: number
  start_ratio: number
  started_at_ms: number
}

export interface KarutaBannerState {
  id: number
  title: string
  reveal: string
  sub: string
  tone: 'info' | 'gold' | 'crimson'
  durationMs: number
}

export type Karuta3DFxEvent =
  | { id: number; kind: 'track_start' }
  | { id: number; kind: 'resolution'; resolution: Karuta3DTrackResolution }
  | { id: number; kind: 'send_flight'; flight: Karuta3DSendFlight }

export interface MotionSubscriber {
  onHover: (hover: OpponentHoverInput) => void
  onSwipe: (swipe: OpponentSwipeInput) => void
}

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never

/**
 * 1v1 经典 3D 歌留多 v2 响应式状态池（全量 snake_case 协议对齐）
 */
export function useDuelState() {
  const [duelState, setDuelState] = useState<Karuta3DMatchSnapshot | null>(null)
  const [phase, setPhase] = useState<Karuta3DPhase>('arranging')
  const [trackNum, setTrackNum] = useState(0)
  const [countdownSec, setCountdownSec] = useState<number | null>(null)
  const [currentTrack, setCurrentTrack] = useState<TrackStartState | null>(null)
  const [lastResolution, setLastResolution] = useState<Karuta3DTrackResolution | null>(null)
  const [sendPrompt, setSendPrompt] = useState<Karuta3DSendPrompt | null>(null)
  const [adjustPendingIds, setAdjustPendingIds] = useState<number[]>([])
  const [adjustEndsAtMs, setAdjustEndsAtMs] = useState<number>(0)
  const [duelEndData, setDuelEndData] = useState<DuelEndData | null>(null)
  const [banner, setBanner] = useState<KarutaBannerState | null>(null)
  const [fxEvent, setFxEvent] = useState<Karuta3DFxEvent | null>(null)
  const [botDifficulty, setBotDifficulty] = useState<'easy' | 'normal' | 'hard'>('normal')
  const [duelSeats, setDuelSeats] = useState<DuelSeats>({ seat1: null, seat2: null })

  const bannerTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const seqRef = useRef(0)
  const motionSubRef = useRef<MotionSubscriber | null>(null)

  const registerMotionSubscriber = useCallback((sub: MotionSubscriber | null) => {
    motionSubRef.current = sub
  }, [])

  const showBanner = useCallback((
    title: string,
    reveal: string,
    sub: string,
    tone: KarutaBannerState['tone'] = 'info',
    durationMs = 0,
  ) => {
    const id = ++seqRef.current
    setBanner({ id, title, reveal, sub, tone, durationMs })
    if (bannerTimerRef.current) clearTimeout(bannerTimerRef.current)
    if (durationMs > 0) {
      bannerTimerRef.current = setTimeout(() => {
        setBanner(prev => (prev?.id === id ? null : prev))
      }, durationMs)
    }
  }, [])

  const clearBanner = useCallback(() => {
    if (bannerTimerRef.current) clearTimeout(bannerTimerRef.current)
    setBanner(null)
  }, [])

  const emitFx = useCallback((fx: DistributiveOmit<Karuta3DFxEvent, 'id'>) => {
    setFxEvent({ ...fx, id: ++seqRef.current } as Karuta3DFxEvent)
  }, [])

  const onSeatUpdate = useCallback((event: { seat1: DuelSeats['seat1']; seat2: DuelSeats['seat2'] }) => {
    setDuelSeats({ seat1: event.seat1, seat2: event.seat2 })
  }, [])

  return {
    duelState, setDuelState,
    phase, setPhase,
    trackNum, setTrackNum,
    countdownSec, setCountdownSec,
    currentTrack, setCurrentTrack,
    lastResolution, setLastResolution,
    sendPrompt, setSendPrompt,
    adjustPendingIds, setAdjustPendingIds,
    adjustEndsAtMs, setAdjustEndsAtMs,
    duelEndData, setDuelEndData,
    duelSeats, setDuelSeats,
    banner, showBanner, clearBanner,
    fxEvent, emitFx,
    botDifficulty, setBotDifficulty,
    onSeatUpdate,
    motionSubRef,
    registerMotionSubscriber,
  }
}

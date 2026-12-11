import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Swords, ZoomIn, ZoomOut } from 'lucide-react'
import { BoardController } from '../../engine3d/BoardController'
import { GRID_COLS } from '../../engine3d/arena3x16'
import { normalizeInputType } from '../../engine3d/cameraFraming'
import type { ArenaPhase, Card3DInput, CursorTelemetry, SafeAreaInsets } from '../../engine3d/types'
import type { Card, Karuta3DCard } from '../../api/types'
import { Button } from '../../components/ui'
import { DuelGiveModal } from '../../components/DuelGiveModal'
import { unlockAudioOnGesture } from '../../utils/audioUnlock'
import { useDuelHudSettings, type DuelHudSettings } from './useDuelHudSettings'
import type { UseRoomGameDuel } from './useRoomGame'
import type { useDuelAudio } from './useDuelAudio'

interface Duel3DArenaProps {
  duel: UseRoomGameDuel
  roomCards?: Card[]
  currentUserId: number
  isSpectator: boolean
  isPaused: boolean
  audio: ReturnType<typeof useDuelAudio>
  hud?: DuelHudSettings
}

function to3DCards(cards: Karuta3DCard[]): Card3DInput[] {
  return cards.map((c, idx) => ({
    id: c.id,
    displayText: c.display_text,
    series: c.series ?? '',
    coverUrl: c.cover_url,
    slotIndex: typeof c.slot_index === 'number' ? c.slot_index : idx,
    mask: c.mask ?? null,
  }))
}

export function Duel3DArena({ duel, roomCards = [], currentUserId, isSpectator, audio, hud }: Duel3DArenaProps) {
  const fallbackHud = useDuelHudSettings()
  const activeHud = hud ?? fallbackHud

  const hostRef = useRef<HTMLDivElement>(null)
  const safeProbeRef = useRef<HTMLDivElement>(null)
  const controllerRef = useRef<BoardController | null>(null)

  const [focusSelf, setFocusSelf] = useState(false)
  const [showGiveModal, setShowGiveModal] = useState(false)
  const [previewCard, setPreviewCard] = useState<Card3DInput | null>(null)
  const [adjustSec, setAdjustSec] = useState(30)
  const [cursor, setCursor] = useState<CursorTelemetry>({
    visible: false,
    clientX: 0,
    clientY: 0,
    swiping: false,
    angleRad: 0,
  })

  const ds = duel.duelState
  const viewerIsP2 = !!ds && ds.player2.user_id === currentUserId
  const myPlayer = ds ? (viewerIsP2 ? ds.player2 : ds.player1) : null
  const oppPlayer = ds ? (viewerIsP2 ? ds.player1 : ds.player2) : null
  const isHost = !!ds && ds.player1.user_id === currentUserId
  const myReady = myPlayer?.ready ?? false
  const oppReady = oppPlayer?.ready ?? false
  const cardDisplayMode = ds?.card_display_mode ?? 'image_only'
  const canIAdjust = !isSpectator && duel.phase === 'post_adjust' && duel.adjustPendingIds.includes(currentUserId)
  const arrangeLocked = duel.phase === 'post_adjust' ? !canIAdjust : myReady
  const canFocusSelf = duel.phase === 'arranging' && !myReady && !isSpectator

  const myCards3D = useMemo(() => to3DCards(myPlayer?.cards ?? []), [myPlayer?.cards])
  const oppCards3D = useMemo(() => to3DCards(oppPlayer?.cards ?? []), [oppPlayer?.cards])

  const audioRef = useRef(audio)
  audioRef.current = audio
  const cardsMapRef = useRef(new Map<number, string>())
  useEffect(() => {
    const m = new Map<number, string>()
    roomCards.forEach((c) => {
      const url = c.audio_url || c.audios?.[0]?.audio_url
      if (url) m.set(c.id, url)
    })
    cardsMapRef.current = m
  }, [roomCards])
  const registerMotionRef = useRef(duel.registerMotionSubscriber)
  registerMotionRef.current = duel.registerMotionSubscriber
  const auditionRef = useRef(activeHud.auditionEnabled)
  auditionRef.current = activeHud.auditionEnabled

  const cbRef = useRef({
    arrangeMove: duel.onArrangeMove,
    swipeContact: duel.onSwipeContact,
    pointerHover: duel.onPointerHover,
    swipeTrail: duel.onSwipeTrail,
    giveCard: duel.onGiveCard,
  })
  cbRef.current = {
    arrangeMove: duel.onArrangeMove,
    swipeContact: duel.onSwipeContact,
    pointerHover: duel.onPointerHover,
    swipeTrail: duel.onSwipeTrail,
    giveCard: duel.onGiveCard,
  }

  const arenaPhase: ArenaPhase = useMemo(() => {
    if (isSpectator && duel.phase === 'duel') return 'verdict_reveal'
    if (duel.sendPrompt && duel.sendPrompt.from_user_id === currentUserId) return 'send_pick'
    return duel.phase
  }, [isSpectator, duel.phase, duel.sendPrompt, currentUserId])

  const measureSafeInsets = useCallback((): SafeAreaInsets => {
    const probe = safeProbeRef.current
    if (!probe || typeof window === 'undefined' || typeof window.getComputedStyle !== 'function') {
      return { top: 8, right: 24, bottom: 24, left: 24 }
    }
    const cs = window.getComputedStyle(probe)
    const parsePx = (raw: string, fallback: number) => {
      const v = Number.parseFloat(raw)
      return Number.isFinite(v) ? v : fallback
    }
    return {
      top: Math.max(8, parsePx(cs.paddingTop, 0)),
      right: Math.max(24, parsePx(cs.paddingRight, 24)),
      bottom: Math.max(24, parsePx(cs.paddingBottom, 24)),
      left: Math.max(24, parsePx(cs.paddingLeft, 24)),
    }
  }, [])

  const initSnapRef = useRef({
    myCards3D,
    oppCards3D,
    ready: Boolean(ds && Array.isArray(myPlayer?.cards) && Array.isArray(oppPlayer?.cards)),
    arenaPhase,
    cameraZoomPct: activeHud.cameraZoomPct,
    cameraPitchDeg: activeHud.cameraPitchDeg,
    focusSelf: canFocusSelf && focusSelf,
    showHitbox: activeHud.showHitbox,
    arrangeLocked,
    cardDisplayMode,
    maxDist: ds?.max_swipe_distance_cm,
    cooldownMs: ds?.swipe_cooldown_ms,
  })
  initSnapRef.current = {
    myCards3D,
    oppCards3D,
    ready: Boolean(ds && Array.isArray(myPlayer?.cards) && Array.isArray(oppPlayer?.cards)),
    arenaPhase,
    cameraZoomPct: activeHud.cameraZoomPct,
    cameraPitchDeg: activeHud.cameraPitchDeg,
    focusSelf: canFocusSelf && focusSelf,
    showHitbox: activeHud.showHitbox,
    arrangeLocked,
    cardDisplayMode,
    maxDist: ds?.max_swipe_distance_cm,
    cooldownMs: ds?.swipe_cooldown_ms,
  }

  // 构建 Three.js 场景（挂载期严格只执行一次）
  useEffect(() => {
    const el = hostRef.current
    if (!el) return
    const ctrl = new BoardController({
      container: el,
      callbacks: {
        onArrangeMove: (fromSlot, toSlot) => cbRef.current.arrangeMove(fromSlot, toSlot),
        onArrangeCardPreview: (card) => {
          setPreviewCard(card)
          const audioUrl = cardsMapRef.current.get(card.id)
          if (auditionRef.current && audioUrl) {
            audioRef.current.playAudition(audioUrl)
          }
        },
        onSwipeContact: payload => cbRef.current.swipeContact(payload),
        onSwipeTrail: payload => cbRef.current.swipeTrail(payload),
        onPointerHover: payload => cbRef.current.pointerHover(payload),
        onSendCardPick: (cardId) => {
          setShowGiveModal(false)
          cbRef.current.giveCard(cardId)
        },
        onCursorChange: setCursor,
        onAudioInteraction: () => { audioRef.current.ensureCtx() },
        onSnapFeedback: () => { audioRef.current.playSnap() },
        onWhooshFeedback: () => { audioRef.current.playWhoosh() },
        onSlapFeedback: () => { audioRef.current.playSlap() },
      },
    })
    controllerRef.current = ctrl
    const snap = initSnapRef.current
    ctrl.setPhase(snap.arenaPhase)
    ctrl.setShowHitbox(snap.showHitbox)
    ctrl.setPhysicsConfig({
      maxSwipeDistanceCm: snap.maxDist,
      swipeCooldownMs: snap.cooldownMs,
      arrangeLocked: snap.arrangeLocked,
      auditionEnabled: auditionRef.current,
      cardDisplayMode: snap.cardDisplayMode,
      cameraZoomPct: snap.cameraZoomPct,
      cameraPitchDeg: snap.cameraPitchDeg,
      focusSelf: snap.focusSelf,
      safeInsets: measureSafeInsets(),
    })
    if (snap.ready) {
      ctrl.syncCards(snap.myCards3D, snap.oppCards3D)
    }

    registerMotionRef.current({
      onHover: hover => ctrl.applyOpponentHover(hover),
      onSwipe: swipe => ctrl.applyOpponentSwipe(swipe),
    })

    const syncInsets = () => {
      ctrl.setSafeInsets?.(measureSafeInsets())
    }
    window.addEventListener('resize', syncInsets)
    window.addEventListener('orientationchange', syncInsets)

    return () => {
      window.removeEventListener('resize', syncInsets)
      window.removeEventListener('orientationchange', syncInsets)
      registerMotionRef.current(null)
      ctrl.dispose()
      controllerRef.current = null
    }
  }, [measureSafeInsets])

  // 全局指针作用域检测：移入 3D 画布以外区域立即隐藏小手与 3D 环
  useEffect(() => {
    const handleGlobalPointer = (e: PointerEvent) => {
      const ctrl = controllerRef.current
      const host = hostRef.current
      if (!ctrl || !host) return
      if (e.pointerType) {
        ctrl.notifyInputType?.(normalizeInputType(e.pointerType))
      }
      const onCanvas = e.target instanceof Node && host.contains(e.target)
      ctrl.setPointerSuspended(!onCanvas)
      if (!onCanvas) {
        setCursor(prev => (prev.visible ? { ...prev, visible: false } : prev))
      }
    }
    const hideCursor = () => {
      controllerRef.current?.setPointerSuspended(true)
      setCursor(prev => (prev.visible ? { ...prev, visible: false } : prev))
    }
    window.addEventListener('pointermove', handleGlobalPointer, true)
    window.addEventListener('pointerdown', handleGlobalPointer, true)
    window.addEventListener('blur', hideCursor)
    document.documentElement.addEventListener('mouseleave', hideCursor)
    return () => {
      window.removeEventListener('pointermove', handleGlobalPointer, true)
      window.removeEventListener('pointerdown', handleGlobalPointer, true)
      window.removeEventListener('blur', hideCursor)
      document.documentElement.removeEventListener('mouseleave', hideCursor)
    }
  }, [])

  // 同步 3×16 牌面与物理参数（局部空数据保护）
  useEffect(() => {
    if (!ds || !Array.isArray(myPlayer?.cards) || !Array.isArray(oppPlayer?.cards)) return
    controllerRef.current?.syncCards(myCards3D, oppCards3D)
  }, [ds, myPlayer?.cards, oppPlayer?.cards, myCards3D, oppCards3D])

  useEffect(() => {
    controllerRef.current?.setPhase(arenaPhase)
    if (arenaPhase !== 'send_pick') setShowGiveModal(false)
    if (arenaPhase !== 'arranging') setPreviewCard(null)
  }, [arenaPhase])

  // 一旦准备或离开自由布阵阶段，强制退回全景视角并锁定
  useEffect(() => {
    if (!canFocusSelf && focusSelf) {
      setFocusSelf(false)
      controllerRef.current?.setFocusSelf?.(false)
    }
  }, [canFocusSelf, focusSelf])

  useEffect(() => {
    controllerRef.current?.setShowHitbox(activeHud.showHitbox)
    controllerRef.current?.setPhysicsConfig({
      maxSwipeDistanceCm: ds?.max_swipe_distance_cm,
      swipeCooldownMs: ds?.swipe_cooldown_ms,
      arrangeLocked,
      auditionEnabled: activeHud.auditionEnabled,
      cardDisplayMode,
      cameraZoomPct: activeHud.cameraZoomPct,
      cameraPitchDeg: activeHud.cameraPitchDeg,
      focusSelf: canFocusSelf && focusSelf,
    })
  }, [
    ds?.max_swipe_distance_cm,
    ds?.swipe_cooldown_ms,
    arrangeLocked,
    activeHud.showHitbox,
    activeHud.auditionEnabled,
    activeHud.cameraZoomPct,
    activeHud.cameraPitchDeg,
    cardDisplayMode,
    canFocusSelf,
    focusSelf,
  ])

  // 驱动 3D 开曲时间戳 / 吹哨飞牌 / 磁吸归位 / 送牌抛物线演出
  const lastFxIdRef = useRef(0)
  useEffect(() => {
    const fx = duel.fxEvent
    if (!fx || fx.id === lastFxIdRef.current) return
    lastFxIdRef.current = fx.id
    const ctrl = controllerRef.current
    if (!ctrl) return

    if (fx.kind === 'track_start') {
      ctrl.setTrackStartPerfMs(performance.now())
    } else if (fx.kind === 'resolution') {
      const ev = fx.resolution
      ctrl.resetDisplacedCards()
      const iWon = ev.winner_user_id === currentUserId
      const targetSelf = ev.target_zone === (viewerIsP2 ? 'p2' : 'p1')
      const glow = iWon ? (targetSelf ? 0xfbbf24 : 0x22d3ee) : 0xf43f5e
      const dir = viewerIsP2 ? { x: -ev.hit_dir.x, z: -ev.hit_dir.z } : ev.hit_dir
      ev.removed_card_ids?.forEach((cid) => {
        ctrl.launchWinningCard(cid, dir, glow, iWon)
      })
    } else if (fx.kind === 'send_flight') {
      const fl = fx.flight
      if (fl.card) {
        const toZone = fl.to_user_id === currentUserId ? 'self' : 'enemy'
        ctrl.triggerSendFlight(
          {
            id: fl.card.id,
            displayText: fl.card.display_text,
            series: fl.card.series ?? '',
            coverUrl: fl.card.cover_url,
            slotIndex: fl.to_slot >= 0 ? fl.to_slot : 0,
            mask: fl.card.mask ?? null,
          },
          toZone,
          fl.to_slot,
          fl.discarded_overflow,
        )
      }
    }
  }, [duel.fxEvent, currentUserId, viewerIsP2])

  // 战后 30 秒整阵倒计时刷新
  useEffect(() => {
    if (duel.phase !== 'post_adjust' || !duel.adjustEndsAtMs) return
    const update = () => {
      setAdjustSec(Math.max(0, Math.ceil((duel.adjustEndsAtMs - Date.now()) / 1000)))
    }
    update()
    const timer = setInterval(update, 250)
    return () => clearInterval(timer)
  }, [duel.phase, duel.adjustEndsAtMs])

  const handleToggleFocusSelf = () => {
    if (!canFocusSelf) return
    setFocusSelf((prev) => {
      const next = !prev
      controllerRef.current?.setFocusSelf?.(next)
      return next
    })
  }

  const handleReadyClick = () => {
    const ctx = audio.ensureCtx()
    unlockAudioOnGesture(ctx)
    if (!myReady && focusSelf) {
      setFocusSelf(false)
      controllerRef.current?.setFocusSelf?.(false)
    }
    duel.onToggleReady(!myReady)
  }

  const handleConfirmAdjustClick = () => {
    const ctx = audio.ensureCtx()
    unlockAudioOnGesture(ctx)
    duel.onConfirmAdjust()
  }

  const previewRowNames = ['前排 (上段)', '中排 (中段)', '后排 (下段)']

  return (
    <div className="karuta-touch-surface relative flex-1 min-h-0 overflow-hidden bg-ink-deep select-none overscroll-none">
      {/* 移动端安全区像素探针（与 env(safe-area-inset-*) 联动） */}
      <div ref={safeProbeRef} aria-hidden="true" className="karuta-safe-probe pointer-events-none absolute top-0 left-0 opacity-0" />

      {/* 纯净 3D 舞台容器（角落信息与控制已全部外置至顶栏，绝不遮挡歌牌与桌面） */}
      <div
        ref={hostRef}
        onContextMenu={e => e.preventDefault()}
        className={`karuta-touch-surface absolute inset-0 w-full h-full touch-none select-none ${cursor.visible ? 'cursor-none' : 'cursor-default'}`}
      />

      {/* 自定义 SVG 小手指针（仅 PC 鼠标悬停桌面时显示；触控端由 3D 常驻手掌呈现） */}
      {cursor.visible && (
        <div
          className="fixed top-0 left-0 pointer-events-none z-toast flex items-center justify-center"
          style={{ transform: `translate(${cursor.clientX}px, ${cursor.clientY}px) translate(-50%, -50%)` }}
        >
          <div
            className="relative z-10 transition-transform duration-75"
            style={{
              transform: cursor.swiping
                ? `rotate(${Math.max(-45, Math.min(45, ((cursor.angleRad * 180) / Math.PI) * 0.35))}deg) scale(1.12)`
                : 'scale(1)',
            }}
          >
            {!cursor.swiping ? (
              <svg width="38" height="38" viewBox="0 0 48 48" fill="none">
                <path
                  d="M18 24V11C18 9.34 19.34 8 21 8C22.66 8 24 9.34 24 11V21M24 21V9C24 7.34 25.34 6 27 6C28.66 6 30 7.34 30 9V21M30 21V12C30 10.34 31.34 9 33 9C34.66 9 36 10.34 36 12V27C36 34.18 30.18 40 23 40H21C15.48 40 11 35.52 11 30V22C11 20.34 12.34 19 14 19C15.66 19 17 20.34 17 22V25"
                  className="karuta-hand-open-fill"
                  strokeWidth="2.6"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
                <circle cx="24" cy="29" r="3" className="karuta-hand-open-dot" />
              </svg>
            ) : (
              <svg width="44" height="44" viewBox="0 0 48 48" fill="none">
                <path d="M7 22L15 14M5 29L13 24" className="karuta-hand-slap-trail" strokeWidth="3" strokeLinecap="round" />
                <path
                  d="M17 23L22 10C22.7 8.5 24.4 7.8 25.9 8.5C27.4 9.2 28 11 27.3 12.5L23.5 21M23.5 21L28.5 10C29.2 8.5 31 7.8 32.5 8.5C34 9.2 34.6 11 33.9 12.5L29.2 22.5M29.2 22.5L34.5 14C35.3 12.6 37.1 12.2 38.5 13C39.9 13.8 40.3 15.6 39.5 17L32.8 29.5C29.8 35.5 23.2 39 16.8 37.5C12.2 36.4 9.6 31.8 11.2 27.3L14.5 19.5C15.1 18 16.8 17.3 18.3 17.9"
                  className="karuta-hand-slap-fill"
                  strokeWidth="2.6"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
            )}
          </div>
        </div>
      )}

      {/* 布阵期单卡预览提示 */}
      {!activeHud.compactHud && duel.phase === 'arranging' && previewCard && (
        <div className="hud-zone fixed bottom-24 left-4 z-20 pointer-events-none">
          <div className="karuta-glass-strong rounded-2xl px-4 py-3 shadow-modal border border-info/45 max-w-xs">
            <div className="text-[10px] font-bold text-info uppercase tracking-wider mb-0.5">布阵试听预览</div>
            <div className="text-body font-bold text-white leading-tight">{previewCard.displayText}</div>
            {previewCard.series && (
              <div className="text-tiny text-gold font-semibold mt-0.5">《{previewCard.series}》</div>
            )}
            <div className="text-tiny text-muted mt-1">
              {previewRowNames[Math.floor(previewCard.slotIndex / GRID_COLS)] ?? '阵地'} · 第 {(previewCard.slotIndex % GRID_COLS) + 1} 列
            </div>
          </div>
        </div>
      )}

      {/* 5 秒开局倒计时叠加层 */}
      {duel.phase === 'countdown' && duel.countdownSec !== null && duel.countdownSec > 0 && (
        <div className="fixed inset-0 z-30 pointer-events-none flex flex-col items-center justify-center">
          <div className="karuta-glass-strong rounded-3xl px-10 py-6 text-center shadow-modal border-2 border-gold/60">
            <div className="text-display font-serif font-bold text-gold">{duel.countdownSec}</div>
            <div className="text-caption font-bold text-info mt-2">预加载前 3 首音频与双端时钟对齐…</div>
          </div>
        </div>
      )}

      {/* 居中裁判吹哨揭晓横幅（仅在吹哨之后显示，观察窗期间严格静默无剧透） */}
      {duel.banner && duel.phase !== 'duel' && (
        <div className="fixed top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 z-30 pointer-events-none">
          <div
            className={`karuta-glass-strong rounded-2xl px-6 py-4 text-center shadow-modal border-2 min-w-64 ${
              duel.banner.tone === 'crimson'
                ? 'border-crimson/70'
                : duel.banner.tone === 'gold'
                  ? 'border-gold/70'
                  : 'border-info/70'
            }`}
          >
            <div className="text-title font-bold text-white">{duel.banner.title}</div>
            {duel.banner.reveal && (
              <div className="text-body font-bold text-gold mt-1">{duel.banner.reveal}</div>
            )}
            <div className="text-caption text-body-text/85 mt-1">{duel.banner.sub}</div>
          </div>
        </div>
      )}

      {/* 底部舞台指令条：自由布阵 / 聚焦自阵 / 送牌 / 战后调阵 */}
      <div className="hud-zone karuta-safe-bottom fixed left-1/2 -translate-x-1/2 z-20 w-[94vw] max-w-3xl flex justify-center pointer-events-none">
        {duel.phase === 'arranging' && ds && (
          <div className="karuta-glass-strong rounded-2xl px-3 sm:px-4 py-2 sm:py-2.5 flex flex-wrap items-center justify-center gap-2 shadow-modal pointer-events-auto cursor-default">
            <div className="flex items-center gap-1 bg-ink-deep/80 p-1 rounded-xl border border-border/60 text-tiny">
              <Button
                size="xs"
                variant={ds.deck_size === 25 ? 'gold' : 'ghost'}
                disabled={!isHost || myReady || oppReady || isSpectator}
                onClick={() => duel.onSetDeckSize(25)}
              >
                经典 25 张
              </Button>
              <Button
                size="xs"
                variant={ds.deck_size === 12 ? 'gold' : 'ghost'}
                disabled={!isHost || myReady || oppReady || isSpectator}
                onClick={() => duel.onSetDeckSize(12)}
              >
                速战 12 张
              </Button>
            </div>
            <div className="flex items-center gap-1 bg-ink-deep/80 p-1 rounded-xl border border-border/60 text-tiny">
              <Button
                size="xs"
                variant={cardDisplayMode === 'image_only' ? 'gold' : 'ghost'}
                disabled={!isHost || myReady || oppReady || isSpectator}
                onClick={() => duel.onSetCardDisplay('image_only')}
              >
                纯图卡面
              </Button>
              <Button
                size="xs"
                variant={cardDisplayMode === 'image_text' ? 'gold' : 'ghost'}
                disabled={!isHost || myReady || oppReady || isSpectator}
                onClick={() => duel.onSetCardDisplay('image_text')}
              >
                图 + 歌名
              </Button>
            </div>
            {canFocusSelf && (
              <Button
                size="xs"
                variant={focusSelf ? 'gold' : 'outline'}
                onClick={handleToggleFocusSelf}
                icon={focusSelf ? <ZoomOut size={13} /> : <ZoomIn size={13} />}
              >
                {focusSelf ? '恢复全景' : '放大自阵'}
              </Button>
            )}
            <span className="hidden md:inline text-tiny text-muted">
              点击或拖拽自阵歌牌至 3×16 任意槽位 {oppReady ? '· 对手已就绪 ✓' : '· 等待双方准备'}
            </span>
            <Button
              size="sm"
              variant={myReady ? 'outline' : 'gold'}
              disabled={isSpectator || (myReady && oppReady)}
              onClick={handleReadyClick}
              icon={<Swords size={14} />}
            >
              {myReady ? '取消准备 ✕' : '布阵完毕 · 准备'}
            </Button>
          </div>
        )}

        {duel.phase === 'post_adjust' && ds && (
          <div className="karuta-glass-strong rounded-2xl px-4 py-2.5 flex flex-wrap items-center justify-center gap-3 shadow-modal border border-gold/40 pointer-events-auto cursor-default">
            {canIAdjust ? (
              <>
                <span className="text-caption text-gold font-bold tabular-nums">
                  牌河已变化 · 可拖拽或点击调整自阵分布（还剩 {adjustSec}s）
                </span>
                <Button size="sm" variant="gold" onClick={handleConfirmAdjustClick}>
                  调整完毕 · 确定
                </Button>
              </>
            ) : (
              <span className="text-caption text-info font-bold tabular-nums">
                自阵已就绪 · 等待对方调整阵型（{adjustSec}s）
              </span>
            )}
          </div>
        )}

        {duel.phase === 'duel' && !activeHud.compactHud && (
          <div className="karuta-glass rounded-2xl px-4 py-1 text-center shadow-card pointer-events-none">
            <p className="text-tiny text-body-text/80">
              <span className="text-info font-bold">单侧锁定挥扫：</span>
              触屏滑过 / 拖拽，或 <span className="px-1.5 py-0.5 rounded bg-surface border border-border text-gold font-bold">按住空格</span> + 甩动鼠标
            </p>
          </div>
        )}

        {duel.phase === 'send_pick' && duel.sendPrompt && duel.sendPrompt.from_user_id === currentUserId && (
          <div className="karuta-glass-strong rounded-2xl px-4 py-2.5 flex flex-wrap items-center justify-center gap-3 shadow-modal pointer-events-auto cursor-default">
            <span className="text-caption text-gold font-bold">
              {duel.sendPrompt.receiver_full
                ? '对手 48 格已满：请点击【自阵】1 张牌直接销毁 (-1)'
                : `挑选送牌：请点击【自阵】高亮卡牌送给对手（还需送出 ${duel.sendPrompt.remaining_count} 张）`}
            </span>
            <Button size="xs" variant="outline" onClick={() => setShowGiveModal(true)}>
              从列表选牌
            </Button>
          </div>
        )}
      </div>

      {/* 列表选牌降级弹窗 */}
      {showGiveModal && duel.sendPrompt && duel.sendPrompt.from_user_id === currentUserId && myPlayer && (
        <div className="hud-zone cursor-default">
          <DuelGiveModal
            cards={myPlayer.cards}
            onGive={(cardId) => {
              setShowGiveModal(false)
              duel.onGiveCard(cardId)
            }}
          />
        </div>
      )}
    </div>
  )
}

import { useEffect, useRef, useState } from 'react'
import { motion } from 'framer-motion'
import {
  DoorClosed,
  Flag,
  LogOut,
  Maximize,
  Maximize2,
  Minimize,
  Minimize2,
  Pause,
  Play,
  RotateCcw,
  SkipForward,
  SlidersHorizontal,
  Volume2,
  VolumeX,
  Zap,
} from 'lucide-react'
import { api } from '../../api/client'
import type { User, RoomPlayer } from '../../api/types'
import {
  DEFAULT_CAMERA_PITCH_DEG,
  MAX_CAMERA_PITCH_DEG,
  MAX_CAMERA_ZOOM_PCT,
  MIN_CAMERA_PITCH_DEG,
  MIN_CAMERA_ZOOM_PCT,
} from '../../engine3d/cameraFraming'
import { Button, Checkbox, ConfirmDialog, RangeInput } from '../../components/ui'
import { ControlMenu, buildMockResults } from './ControlMenu'
import type { GameResult } from './types'
import type { UseRoomGameDuel } from './useRoomGame'
import type { useDuelAudio } from './useDuelAudio'
import { useDuelHudSettings, type DuelHudSettings } from './useDuelHudSettings'

interface RoomControlBarProps {
  connected: boolean
  roomId: number
  roomCode: string
  isHost: boolean
  isPaused: boolean
  /** 当前处于 reading 阶段（控制"跳到结算"调试按钮的可见性） */
  isReading: boolean
  user: User | null
  players: RoomPlayer[]
  duel?: UseRoomGameDuel
  audio?: ReturnType<typeof useDuelAudio>
  hud?: DuelHudSettings
  onPauseResume: () => void
  onCloseRoom: () => void
  onLeaveRoom: () => void
  /** 调试：跳到结算画面——组件生成模拟结果，页面负责落状态 */
  onDebugEnd: (results: GameResult[]) => void
}

function getPhaseLabel(phase: string): string {
  switch (phase) {
    case 'arranging': return '自由布阵期'
    case 'countdown': return '5 秒开局倒计时'
    case 'duel': return '1v1 盲听对战'
    case 'verdict_reveal': return '裁判揭晓'
    case 'send_pick': return '送牌时间'
    case 'send_flight': return '送牌飞行'
    case 'post_adjust': return '战后调整阵型'
    case 'next_prep': return '准备下一首'
    default: return '对局结束'
  }
}

/** 集成在外部顶栏里的无剧透播放器条（不占用 3D 游戏内部空间，任何分辨率都不遮挡歌牌） */
function ExternalAudioPlayer({
  duel,
  audio,
  isPaused,
}: {
  duel: UseRoomGameDuel
  audio: ReturnType<typeof useDuelAudio>
  isPaused: boolean
}) {
  const waveCanvasRef = useRef<HTMLCanvasElement>(null)
  const audioRef = useRef(audio)
  audioRef.current = audio
  const trackRef = useRef(duel.currentTrack)
  trackRef.current = duel.currentTrack
  const phaseRef = useRef(duel.phase)
  phaseRef.current = duel.phase
  const pausedRef = useRef(isPaused)
  pausedRef.current = isPaused

  const [muted, setMuted] = useState(audio.muted)
  const [displaySec, setDisplaySec] = useState('15.0')
  const [progressPct, setProgressPct] = useState(100)

  const showPlayer = !!duel.currentTrack
    && ['duel', 'verdict_reveal', 'send_pick', 'send_flight', 'post_adjust'].includes(duel.phase)

  useEffect(() => {
    if (!showPlayer) return
    let rafId = 0
    const tick = () => {
      audioRef.current.drawWaveform(waveCanvasRef.current)
      const track = trackRef.current
      if (track && phaseRef.current === 'duel' && !pausedRef.current) {
        const elapsed = (Date.now() - track.started_at_ms) / 1000
        const remain = Math.max(0, track.round_time - elapsed)
        setDisplaySec(remain.toFixed(1))
        setProgressPct(Math.max(0, Math.min(100, (remain / track.round_time) * 100)))
      } else if (track && phaseRef.current !== 'duel') {
        setProgressPct(0)
        setDisplaySec('0.0')
      }
      rafId = requestAnimationFrame(tick)
    }
    rafId = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(rafId)
  }, [showPlayer])

  if (!showPlayer || !duel.currentTrack) return null

  return (
    <div className="order-last basis-full sm:order-none sm:basis-auto sm:flex-1 flex items-center justify-center min-w-0 pt-1 sm:pt-0">
      <div className="flex items-center gap-2 px-2.5 sm:px-3 py-1 rounded-xl bg-surface/90 border border-border/70 w-full sm:w-auto sm:max-w-md min-w-0">
        <span className="text-tiny font-bold px-2 py-0.5 rounded-full bg-info/20 text-info border border-info/30 shrink-0">
          第 {duel.currentTrack.track_num} 首
        </span>
        <span className="text-tiny font-semibold text-gold-light truncate min-w-0 flex-1">
          {duel.lastResolution
            ? `♪ ${duel.lastResolution.reveal_title}${duel.lastResolution.reveal_work ? ` —《${duel.lastResolution.reveal_work}》` : ''}`
            : '盲听抢牌中…'}
        </span>
        <canvas
          ref={waveCanvasRef}
          width={120}
          height={20}
          className="hidden sm:block w-24 h-5 rounded bg-ink-deep/90 border border-border/50 shrink-0"
        />
        <div className="w-16 sm:w-20 h-1.5 bg-ink-deep rounded-full overflow-hidden shrink-0">
          <div
            className="h-full bg-gradient-to-r from-info via-gold to-crimson transition-all duration-75"
            style={{ width: `${progressPct}%` }}
          />
        </div>
        <span className="text-tiny font-bold text-gold tabular-nums shrink-0">{displaySec}s</span>
        <Button
          size="xs"
          variant="ghost"
          onClick={() => setMuted(audio.toggleMute())}
          title={muted ? '开启声音' : '静音'}
          icon={muted ? <VolumeX size={14} /> : <Volume2 size={14} />}
        />
      </div>
    </div>
  )
}

/**
 * 唯一一处 3D 歌留多对局信息、双边记分板与视效设置栏（固定在 3D 画布外部上方，绝不遮挡桌面或重复渲染）。
 */
function OuterDuelHudStrip({
  duel,
  audio,
  hud,
  currentUserId,
}: {
  duel: UseRoomGameDuel
  audio?: ReturnType<typeof useDuelAudio>
  hud: DuelHudSettings
  currentUserId: number
}) {
  const settingsRef = useRef<HTMLDivElement>(null)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [muted, setMuted] = useState(() => audio?.muted ?? false)
  const [isFullscreen, setIsFullscreen] = useState(
    () => typeof document !== 'undefined' && Boolean(document.fullscreenElement),
  )

  const canFullscreen = typeof document !== 'undefined'
    && typeof document.documentElement?.requestFullscreen === 'function'
    && document.fullscreenEnabled !== false

  useEffect(() => {
    const onFs = () => setIsFullscreen(Boolean(document.fullscreenElement))
    document.addEventListener('fullscreenchange', onFs)
    return () => document.removeEventListener('fullscreenchange', onFs)
  }, [])

  useEffect(() => {
    if (!settingsOpen) return
    const onDown = (e: PointerEvent) => {
      if (settingsRef.current && e.target instanceof Node && !settingsRef.current.contains(e.target)) {
        setSettingsOpen(false)
      }
    }
    window.addEventListener('pointerdown', onDown, true)
    return () => window.removeEventListener('pointerdown', onDown, true)
  }, [settingsOpen])

  const ds = duel.duelState
  if (!ds) return null

  const viewerIsP2 = ds.player2.user_id === currentUserId
  const myPlayer = viewerIsP2 ? ds.player2 : ds.player1
  const oppPlayer = viewerIsP2 ? ds.player1 : ds.player2
  const phaseLabel = getPhaseLabel(duel.phase)

  const handleToggleAudition = (checked: boolean) => {
    hud.setAuditionEnabled(checked)
    if (!checked) audio?.stopTrack()
  }

  const handleToggleMute = () => {
    if (!audio) return
    setMuted(audio.toggleMute())
  }

  const handleToggleFullscreen = () => {
    if (!canFullscreen) return
    if (document.fullscreenElement) {
      void document.exitFullscreen().catch(() => null)
    } else {
      void document.documentElement.requestFullscreen().catch(() => null)
    }
  }

  return (
    <div className="relative bg-ink-deep/90 border-b border-border/45 px-3 sm:px-4 py-1.5 flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-tiny">
      {/* 左侧：对局模式、当前阶段与桌面规格（精简模式自动收敛为紧凑阶段标签） */}
      <div className="flex items-center gap-2 min-w-0">
        {!hud.compactHud && (
          <div className="flex items-center gap-1.5 shrink-0">
            <span className="inline-block w-2 h-2 rounded-full bg-info" />
            <span className="font-serif font-bold text-gold-light truncate max-w-36 sm:max-w-none">
              经典 1v1 动漫歌留多
            </span>
          </div>
        )}
        <span className="px-2 py-0.5 rounded-full bg-gold/15 text-gold border border-gold/30 font-semibold shrink-0">
          {phaseLabel}
        </span>
        {!hud.compactHud && (
          <span className="hidden lg:inline-block px-2 py-0.5 rounded-full bg-surface/80 text-body-text/75 border border-border/50 font-semibold shrink-0">
            87×52cm · 3×16
          </span>
        )}
      </div>

      {/* 中间：1v1 双边实时余牌与准备/回合进度 */}
      <div className="flex items-center gap-2 sm:gap-3 min-w-0">
        <div className="flex items-center gap-1.5 min-w-0">
          <span className="w-2 h-2 rounded-full bg-crimson shrink-0" />
          <span className="font-bold text-crimson truncate max-w-20 sm:max-w-28">{oppPlayer.username}</span>
          {duel.phase === 'arranging' && oppPlayer.ready && (
            <span className="text-[10px] px-1.5 py-0.5 rounded bg-success/20 text-success border border-success/40 font-bold shrink-0">
              已准备
            </span>
          )}
          <span className="px-2 py-0.5 rounded-full bg-crimson/20 text-crimson font-bold tabular-nums shrink-0">
            {oppPlayer.cards.length} 张
          </span>
        </div>

        <span className="text-muted/60 font-bold shrink-0">vs</span>

        <div className="flex items-center gap-1.5 min-w-0">
          <span className="w-2 h-2 rounded-full bg-info shrink-0" />
          <span className="font-bold text-info truncate max-w-20 sm:max-w-28">{myPlayer.username} (我)</span>
          {duel.phase === 'arranging' && myPlayer.ready && (
            <span className="text-[10px] px-1.5 py-0.5 rounded bg-success/20 text-success border border-success/40 font-bold shrink-0">
              已准备
            </span>
          )}
          <span className="px-2 py-0.5 rounded-full bg-info/20 text-info font-bold tabular-nums shrink-0">
            {myPlayer.cards.length} 张
          </span>
        </div>

        {!hud.compactHud && (
          <span className="hidden xl:inline text-muted/75 tabular-nums shrink-0">
            {duel.trackNum > 0 ? `· 第 ${duel.trackNum} 首` : '· 先清零者胜'}
          </span>
        )}
      </div>

      {/* 右侧：精简模式开关 & 唯一统一设置菜单 */}
      <div ref={settingsRef} className="relative flex items-center gap-1.5 shrink-0">
        <Button
          size="xs"
          variant={hud.compactHud ? 'gold' : 'ghost'}
          onClick={() => hud.setCompactHud(prev => !prev)}
          icon={hud.compactHud ? <Maximize2 size={12} /> : <Minimize2 size={12} />}
          aria-label={hud.compactHud ? '展开 HUD' : '精简 HUD'}
        >
          {hud.compactHud ? '展开 HUD' : '精简 HUD'}
        </Button>

        <Button
          size="xs"
          variant={settingsOpen ? 'gold' : 'outline'}
          onClick={() => setSettingsOpen(prev => !prev)}
          icon={<SlidersHorizontal size={12} />}
          aria-label="画面与操作设置"
        >
          设置
        </Button>

        {settingsOpen && (
          <div className="absolute right-0 top-full mt-1.5 z-dropdown karuta-glass-strong rounded-2xl p-3 shadow-modal border border-gold/35 w-64 flex flex-col gap-2.5 text-tiny animate-menu-in">
            <div className="flex flex-col gap-1">
              <div className="flex items-center justify-between text-body-text/90">
                <span>画面缩放</span>
                <span className="font-bold text-gold tabular-nums">{hud.cameraZoomPct}%</span>
              </div>
              <RangeInput
                aria-label="画面缩放"
                min={MIN_CAMERA_ZOOM_PCT}
                max={MAX_CAMERA_ZOOM_PCT}
                step={1}
                value={hud.cameraZoomPct}
                onChange={hud.setCameraZoomPct}
              />
            </div>

            <div className="flex flex-col gap-1">
              <div className="flex items-center justify-between text-body-text/90">
                <span>竞技俯角</span>
                <span className="font-bold text-gold tabular-nums">{hud.cameraPitchDeg}°</span>
              </div>
              <RangeInput
                aria-label="竞技俯角"
                min={MIN_CAMERA_PITCH_DEG}
                max={MAX_CAMERA_PITCH_DEG}
                step={1}
                value={hud.cameraPitchDeg}
                onChange={hud.setCameraPitchDeg}
              />
              <div className="flex items-center gap-1.5 pt-0.5">
                <Button
                  size="xs"
                  variant={hud.cameraPitchDeg === DEFAULT_CAMERA_PITCH_DEG ? 'gold' : 'ghost'}
                  className="flex-1"
                  onClick={() => hud.setCameraPitchDeg(DEFAULT_CAMERA_PITCH_DEG)}
                >
                  68° 竞技俯角
                </Button>
                <Button
                  size="xs"
                  variant={hud.cameraPitchDeg === 82 ? 'gold' : 'ghost'}
                  className="flex-1"
                  onClick={() => hud.setCameraPitchDeg(82)}
                >
                  82° 顶视无畸变
                </Button>
              </div>
            </div>

            <div className="h-px bg-border/50" />

            <div
              onClick={() => handleToggleAudition(!hud.auditionEnabled)}
              className="flex items-center justify-between gap-2 cursor-pointer"
            >
              <span className="text-body-text/90">布阵期点击试听</span>
              <Checkbox size="sm" checked={hud.auditionEnabled} onChange={handleToggleAudition} aria-label="布阵期点击试听" />
            </div>

            <div
              onClick={() => hud.setShowHitbox(!hud.showHitbox)}
              className="flex items-center justify-between gap-2 cursor-pointer"
            >
              <span className="text-body-text/90">显示双层手掌碰撞环</span>
              <Checkbox size="sm" checked={hud.showHitbox} onChange={hud.setShowHitbox} aria-label="显示双层手掌碰撞环" />
            </div>

            <div className="flex items-center gap-1.5 pt-0.5">
              <Button
                size="xs"
                variant="outline"
                className="flex-1"
                onClick={hud.resetView}
                icon={<RotateCcw size={12} />}
              >
                默认视角
              </Button>
              {audio && (
                <Button
                  size="xs"
                  variant="ghost"
                  onClick={handleToggleMute}
                  icon={muted ? <VolumeX size={12} /> : <Volume2 size={12} />}
                  title={muted ? '开启声音' : '静音'}
                >
                  {muted ? '已静音' : '声音'}
                </Button>
              )}
            </div>

            {canFullscreen && (
              <Button
                size="xs"
                variant={isFullscreen ? 'gold' : 'outline'}
                onClick={handleToggleFullscreen}
                icon={isFullscreen ? <Minimize size={12} /> : <Maximize size={12} />}
              >
                {isFullscreen ? '退出全屏模式' : '全屏模式（隐藏地址栏）'}
              </Button>
            )}
          </div>
        )}
      </div>
    </div>
  )
}

/** 外部控制与固定信息栏：连接状态 / 房间码 / 音频播放器 / 房主控制 + 3D 对局状态与统一设置条 */
export function RoomControlBar({
  connected, roomId, roomCode, isHost, isPaused, isReading, user, players, duel, audio, hud,
  onPauseResume, onCloseRoom, onLeaveRoom, onDebugEnd,
}: RoomControlBarProps) {
  const [confirmAction, setConfirmAction] = useState<'forceEnd' | 'debugEnd' | null>(null)
  const fallbackHud = useDuelHudSettings()
  const activeHud = hud ?? fallbackHud

  return (
    <div className="relative z-30">
      <div className="flex flex-wrap sm:flex-nowrap items-center gap-x-3 gap-y-1.5 px-3 sm:px-4 py-1.5 sm:py-2 pr-12 md:pr-4 bg-ink-deep/80 border-b border-gold/10">
        {/* 连接状态 */}
        <div className="flex items-center gap-1.5 shrink-0">
          <motion.div animate={{ opacity: connected ? 1 : [1, 0.3, 1] }}
            transition={{ duration: 1, repeat: connected ? 0 : Infinity }}
            className={`w-1.5 h-1.5 rounded-full ${connected ? 'bg-success' : 'bg-crimson'}`} />
          <span className="text-body-text/40 text-tiny">{connected ? '已连接' : '重连中…'}</span>
        </div>

        {/* 房间码 */}
        <div className="flex items-center gap-1.5 px-2 py-0.5 rounded bg-gold/5 border border-gold/10 shrink-0">
          <span className="text-body-text/40 text-tiny">房间</span>
          <span className="text-gold/80 font-serif text-tiny font-bold tracking-widest">{roomCode}</span>
        </div>

        {/* 外置播放器（不进入 3D 画布，不遮挡歌牌） */}
        {duel && audio ? (
          <ExternalAudioPlayer duel={duel} audio={audio} isPaused={isPaused} />
        ) : (
          <div className="flex-1 min-w-2" />
        )}

        {/* 桌面：操作横排（md 以下收进 ControlMenu） */}
        <div className="hidden md:flex items-center gap-2 shrink-0">
          {isHost && (
            <Button size="sm" variant={isPaused ? 'gold' : 'ghost'} className="shrink-0"
              icon={isPaused ? <Play size={16} /> : <Pause size={16} />}
              onClick={onPauseResume}>
              {isPaused ? '继续对局' : '暂停'}
            </Button>
          )}
          {isHost && (
            <Button size="sm" variant="ghost" className="shrink-0" icon={<SkipForward size={16} />}
              onClick={() => api.rooms.nextCard(roomId).catch(() => null)}
              title="跳过当前牌，直接下一首">
              跳过
            </Button>
          )}
          {isHost ? (
            <Button size="sm" variant="ghost" className="shrink-0 text-crimson/70 hover:text-crimson hover:bg-crimson/10" icon={<DoorClosed size={16} />} onClick={onCloseRoom}>
              解散战场
            </Button>
          ) : (
            <Button size="sm" variant="ghost" className="shrink-0" icon={<LogOut size={16} />} onClick={onLeaveRoom}>
              退出房间
            </Button>
          )}
          {user?.is_admin && (
            <Button size="sm" variant="ghost" className="shrink-0 text-warning/70 hover:text-warning hover:bg-warning/10" icon={<Zap size={16} />} onClick={() => setConfirmAction('forceEnd')}>
              强制结束
            </Button>
          )}
          {(isHost || user?.is_admin) && isReading && (
            <Button size="sm" variant="ghost" className="shrink-0" icon={<Flag size={16} />} onClick={() => setConfirmAction('debugEnd')}>
              跳到结算
            </Button>
          )}
        </div>

        <ConfirmDialog
          open={confirmAction === 'forceEnd'}
          title="强制结束本场对局？"
          description="对局立即结束并进入结算，无法撤销"
          confirmText="强制结束"
          danger
          onConfirm={() => {
            setConfirmAction(null)
            void api.rooms.forceEnd(roomId).catch(() => null)
          }}
          onCancel={() => setConfirmAction(null)}
        />
        <ConfirmDialog
          open={confirmAction === 'debugEnd'}
          title="跳过剩余对局，直接进入结算画面？"
          confirmText="跳到结算"
          onConfirm={() => {
            setConfirmAction(null)
            onDebugEnd(buildMockResults(players))
          }}
          onCancel={() => setConfirmAction(null)}
        />
      </div>

      {/* 固定在 3D 舞台上方的统一对战信息与设置条 */}
      {duel?.duelState && (
        <OuterDuelHudStrip
          duel={duel}
          audio={audio}
          hud={activeHud}
          currentUserId={user?.id ?? 0}
        />
      )}

      {/* 窄屏收纳入口：「⋯」触发钮 + 下拉菜单由 ControlMenu 自带 */}
      <ControlMenu
        roomId={roomId}
        isHost={isHost}
        isPaused={isPaused}
        isReading={isReading}
        user={user}
        players={players}
        onPauseResume={onPauseResume}
        onCloseRoom={onCloseRoom}
        onLeaveRoom={onLeaveRoom}
        onDebugEnd={onDebugEnd}
      />
    </div>
  )
}

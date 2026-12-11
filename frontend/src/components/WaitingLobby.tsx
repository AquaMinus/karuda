import { useState, useEffect, useRef, type RefObject } from 'react'
import { motion } from 'framer-motion'
import type { Room, RoomPlayer } from '../api/types'
import { api } from '../api/client'
import { Avatar, Button, ProgressBar } from './ui'
import { Bot, EyeOff, X } from 'lucide-react'
import { useLocation } from 'react-router-dom'
import { InvitePanel } from '../features/play/InvitePanel'
import { unlockAudioOnGesture } from '../utils/audioUnlock'

const BOT_USERNAME = 'AI·绫波千早'

interface DuelSeats {
  seat1: { user_id: number; username: string } | null
  seat2: { user_id: number; username: string } | null
}

interface WaitingLobbyProps {
  room: Room
  players: RoomPlayer[]
  currentUserId: number
  onKick?: (userId: number) => void
  preloadProgress?: { loaded: number; total: number } | null
  duelSeats?: DuelSeats
  onClaimSeat?: (seat: 1 | 2) => void
  onLeaveSeat?: () => void
  onKickSeat?: (userId: number) => void
  botDifficulty?: 'easy' | 'normal' | 'hard'
  onSetBot?: (enabled: boolean, difficulty?: 'easy' | 'normal' | 'hard') => Promise<void>
  onUnlockAudio?: () => void
}

interface Particle {
  x: number
  y: number
  vx: number
  vy: number
  opacity: number
  size: number
}

function useAmbientParticles(canvasRef: RefObject<HTMLCanvasElement>) {
  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return

    let animId: number
    const particles: Particle[] = []

    const resize = () => {
      if (!canvas.parentElement) return
      canvas.width = canvas.parentElement.offsetWidth
      canvas.height = canvas.parentElement.offsetHeight
    }
    resize()
    window.addEventListener('resize', resize)

    for (let i = 0; i < 30; i++) {
      particles.push({
        x: Math.random() * (canvas.width || 800),
        y: Math.random() * (canvas.height || 400),
        vx: (Math.random() - 0.5) * 0.3,
        vy: -(Math.random() * 0.5 + 0.1),
        opacity: Math.random() * 0.4 + 0.05,
        size: Math.random() * 3 + 1,
      })
    }

    const accentRgb = (getComputedStyle(document.documentElement).getPropertyValue('--accent-primary').trim() || '232,164,184').replace(/,/g, ' ')

    const draw = () => {
      ctx.clearRect(0, 0, canvas.width, canvas.height)
      particles.forEach((p) => {
        ctx.beginPath()
        ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2)
        ctx.fillStyle = `rgb(${accentRgb} / ${p.opacity})`
        ctx.fill()

        p.x += p.vx
        p.y += p.vy
        p.opacity -= 0.001

        if (p.y < -10 || p.opacity <= 0) {
          p.x = Math.random() * canvas.width
          p.y = canvas.height + 10
          p.opacity = Math.random() * 0.4 + 0.05
          p.vy = -(Math.random() * 0.5 + 0.1)
        }
      })
      animId = requestAnimationFrame(draw)
    }

    draw()

    return () => {
      cancelAnimationFrame(animId)
      window.removeEventListener('resize', resize)
    }
  }, [canvasRef])
}

export function WaitingLobby({
  room, players, currentUserId, onKick, preloadProgress,
  duelSeats, onClaimSeat, onLeaveSeat, onKickSeat,
  botDifficulty = 'normal', onSetBot, onUnlockAudio,
}: WaitingLobbyProps) {
  const [starting, setStarting] = useState(false)
  const [botLoading, setBotLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  useAmbientParticles(canvasRef)

  const location = useLocation()
  const focusInvite = (location.state as { focusInvite?: boolean } | null)?.focusInvite === true

  const isHost = room.host_id === currentUserId

  const preloadPercent = preloadProgress
    ? Math.round((preloadProgress.loaded / preloadProgress.total) * 100)
    : 0
  const preloadDone = preloadProgress && preloadProgress.loaded >= preloadProgress.total

  const hasBotSeated = duelSeats?.seat1?.username === BOT_USERNAME || duelSeats?.seat2?.username === BOT_USERNAME
  const observers = players.filter(p => p.role !== 'duel_p1' && p.role !== 'duel_p2')

  const handleToggleBot = async (enabled: boolean, diff: 'easy' | 'normal' | 'hard' = botDifficulty) => {
    if (!onSetBot || botLoading) return
    setBotLoading(true)
    setError(null)
    try {
      await onSetBot(enabled, diff)
    } catch (e) {
      setError(e instanceof Error ? e.message : '操作 AI 对手失败')
    } finally {
      setBotLoading(false)
    }
  }

  const handleStart = async () => {
    setStarting(true)
    setError(null)

    onUnlockAudio?.()
    unlockAudioOnGesture()

    try {
      await api.rooms.start(room.id)
    } catch (e) {
      setError(e instanceof Error ? e.message : '开局失败，请重试')
      setStarting(false)
    }
  }

  return (
    <div className="relative flex flex-col items-center justify-center min-h-[60vh] p-8 overflow-hidden">
      <canvas
        ref={canvasRef}
        className="absolute inset-0 pointer-events-none"
        style={{ opacity: 0.6 }}
      />
      <div className="relative z-10 flex flex-col items-center gap-6 max-w-md w-full">
        <InvitePanel code={room.code} autoFocus={focusInvite} className="w-full" />

        <div className="flex flex-wrap items-center justify-center gap-2 text-tiny text-gold/80">
          <span className="rounded-full border border-gold/25 bg-gold/10 px-3 py-1">
            传统 1v1 · {room.duel_total_cards ?? 50} 牌（8-9-8 阵地）
          </span>
          {room.mask_enabled && (
            <span className="inline-flex items-center gap-1 rounded-full border border-gold/25 bg-gold/10 px-3 py-1">
              <EyeOff size={12} aria-hidden="true" />
              模糊：{room.mask_difficulty === 'easy' ? '简单' : room.mask_difficulty === 'hard' ? '困难' : '普通'}
            </span>
          )}
        </div>

        {/* 1v1 双方席位 */}
        {duelSeats && (
          <div className="w-full">
            <p className="text-gold/50 text-tiny tracking-widest mb-3 text-center font-serif">
              1v1 对阵席位 · 真人联机或加入 AI 陪练
            </p>
            <div className="grid grid-cols-2 gap-3">
              {([1, 2] as const).map((seatNum) => {
                const seat = seatNum === 1 ? duelSeats.seat1 : duelSeats.seat2
                const isMySeat = seat?.user_id === currentUserId
                const isBotSeat = seat?.username === BOT_USERNAME
                return (
                  <motion.div
                    key={seatNum}
                    initial={{ opacity: 0, y: 10 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ delay: seatNum * 0.1 }}
                    className={`flex flex-col items-center gap-2 p-4 rounded-xl border ${
                      seat ? 'bg-gold/10 border-gold/30' : 'bg-body-text/5 border-dashed border-body-text/15'
                    }`}
                  >
                    <span className="text-tiny text-muted font-serif">P{seatNum}</span>
                    {seat ? (
                      <>
                        <div className="w-10 h-10 rounded-full flex items-center justify-center text-lg font-bold border-2 border-gold/40 text-gold bg-gradient-to-br from-accent/20 to-accent/5">
                          {isBotSeat ? <Bot size={18} /> : seat.username.charAt(0).toUpperCase()}
                        </div>
                        <span className="text-caption text-gold font-serif truncate max-w-full">
                          {seat.username}
                        </span>
                        {isBotSeat && isHost && (
                          <div className="flex flex-wrap items-center justify-center gap-1">
                            {([
                              { key: 'easy', label: '轻松' },
                              { key: 'normal', label: '标准' },
                              { key: 'hard', label: '大佬' },
                            ] as const).map(d => (
                              <button
                                key={d.key}
                                type="button"
                                disabled={botLoading}
                                onClick={() => void handleToggleBot(true, d.key)}
                                className={`px-2 py-0.5 rounded text-[10px] border transition ${
                                  botDifficulty === d.key
                                    ? 'bg-gold/20 border-gold text-gold font-bold'
                                    : 'border-border text-muted hover:text-white'
                                }`}
                              >
                                {d.label}
                              </button>
                            ))}
                          </div>
                        )}
                        {isMySeat && (
                          <button
                            onClick={onLeaveSeat}
                            className="text-tiny text-muted hover:text-crimson transition-colors"
                          >
                            离开席位
                          </button>
                        )}
                        {!isMySeat && isHost && isBotSeat && (
                          <button
                            onClick={() => void handleToggleBot(false)}
                            disabled={botLoading}
                            className="text-tiny text-muted hover:text-crimson transition-colors"
                          >
                            移除 AI
                          </button>
                        )}
                        {!isMySeat && isHost && !isBotSeat && onKickSeat && (
                          <button
                            onClick={() => onKickSeat(seat.user_id)}
                            className="text-tiny text-muted hover:text-crimson transition-colors"
                          >
                            踢下席位
                          </button>
                        )}
                      </>
                    ) : (
                      <>
                        <div className="w-10 h-10 rounded-full flex items-center justify-center border border-dashed border-body-text/20">
                          <span className="text-body-text/20 text-lg">?</span>
                        </div>
                        <div className="flex flex-col items-center gap-1.5 w-full">
                          <motion.button
                            whileHover={{ scale: 1.05 }}
                            whileTap={{ scale: 0.95 }}
                            onClick={() => { onUnlockAudio?.(); unlockAudioOnGesture(); onClaimSeat?.(seatNum) }}
                            className="text-tiny px-3 py-1 rounded-lg transition-all bg-gold/10 border border-gold/30 text-gold"
                          >
                            入座
                          </motion.button>
                          {isHost && !hasBotSeated && onSetBot && (
                            <button
                              type="button"
                              disabled={botLoading}
                              onClick={() => void handleToggleBot(true, botDifficulty)}
                              className="inline-flex items-center gap-1 text-[10px] px-2.5 py-1 rounded-lg border border-info/40 bg-info/10 text-info hover:bg-info/20 transition disabled:opacity-50"
                            >
                              <Bot size={11} />
                              添加 AI 对手
                            </button>
                          )}
                        </div>
                      </>
                    )}
                  </motion.div>
                )
              })}
            </div>
          </div>
        )}

        {/* 观战成员（仅在有人观战时展示） */}
        {observers.length > 0 && (
          <div className="w-full">
            <div className="w-full h-px bg-gradient-to-r from-transparent via-border to-transparent mb-4" />
            <p className="text-gold/40 text-tiny tracking-widest mb-3 text-center font-serif">
              旁观席 ({observers.length})
            </p>
            <div className="grid grid-cols-2 gap-2">
              {observers.map((player, i) => (
                <motion.div
                  key={player.user_id}
                  initial={{ opacity: 0, scale: 0.8 }}
                  animate={{ opacity: 1, scale: 1 }}
                  transition={{ delay: i * 0.05 }}
                  className="flex items-center gap-2 px-3 py-2 rounded-lg border border-border bg-surface"
                >
                  <Avatar username={player.username} avatarUrl={player.avatar_url} size={24} />
                  <span className="text-caption truncate flex-1 text-body-text/80">{player.username}</span>
                  {onKick && isHost && player.user_id !== currentUserId && (
                    <button
                      onClick={() => onKick(player.user_id)}
                      className="text-tiny text-muted/40 hover:text-crimson transition-colors shrink-0 px-1"
                      title="踢出房间"
                    >
                      <X size={12} aria-hidden="true" />
                    </button>
                  )}
                </motion.div>
              ))}
            </div>
          </div>
        )}

        {/* 预加载进度条 */}
        {preloadProgress && (
          <div className="w-full">
            <div className="flex items-center justify-between text-tiny mb-1.5">
              {preloadDone ? (
                <span className="text-success/70 tracking-widest">✓ 牌组音画资源已就绪</span>
              ) : (
                <span className="text-muted">正在预加载牌组资源…</span>
              )}
              <span className="text-muted">{preloadProgress.loaded} / {preloadProgress.total}</span>
            </div>
            <ProgressBar value={preloadPercent} tone="gold" className="w-full" />
          </div>
        )}

        {error && (
          <p className="text-crimson text-caption text-center bg-crimson/10 border border-crimson/30 rounded-lg px-4 py-2">
            {error}
          </p>
        )}

        {isHost ? (
          <Button
            onClick={handleStart}
            loading={starting}
            disabled={!duelSeats?.seat1 || !duelSeats?.seat2}
            size="lg"
            className="w-full"
          >
            {duelSeats?.seat1 && duelSeats?.seat2 ? '开始 1v1 3D 决斗' : '请先坐满 P1 / P2（或添加 AI 对手）'}
          </Button>
        ) : (
          <div className="text-center">
            <p className="text-gold/50 text-caption font-serif tracking-widest animate-pulse mb-1">
              等待房主开始 1v1 对局
            </p>
            <p className="text-gold/30 text-tiny">双方入座后即可开战</p>
          </div>
        )}
      </div>
    </div>
  )
}

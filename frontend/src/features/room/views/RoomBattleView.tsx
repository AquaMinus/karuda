import { useEffect, useState } from 'react'
import { Smartphone } from 'lucide-react'
import type { User } from '../../../api/types'
import { Scrim } from '../../../components/ui'
import { ChatRoom } from '../../../components/ChatRoom'
import { EggAnimation } from '../../../components/EggAnimation'
import { Duel3DArena } from '../Duel3DArena'
import { RoomControlBar } from '../RoomControlBar'
import { ConnectionBanner } from '../ConnectionBanner'
import { useDuelHudSettings } from '../useDuelHudSettings'
import type { ChatMsg } from '../useChat'
import type { GameResult } from '../types'
import type { RoomGameState } from '../roomReducer'
import type { UseRoomGameDuel } from '../useRoomGame'
import type { useDuelAudio } from '../useDuelAudio'

export interface RoomBattleViewProps {
  state: RoomGameState
  user: User | null
  connected: boolean
  retries?: number
  chatMessages: ChatMsg[]
  eggEvent: { id: number; fromName: string; targetName: string; isMe: boolean } | null
  duel: UseRoomGameDuel
  audio: ReturnType<typeof useDuelAudio>
  onChatSend: (text: string) => void
  onEgg: (targetId: number) => void
  onPauseResume: () => void
  onCloseRoom: () => void
  onLeaveRoom: () => void
  onDebugEnd: (results: GameResult[]) => void
}

function detectPortraitViewport(): boolean {
  if (typeof window === 'undefined') return false
  return window.innerWidth > 0 && window.innerHeight > 0 && window.innerWidth < window.innerHeight
}

/**
 * 1v1 3D 歌留多全屏对战舞台视图（含移动端触控防冲突与竖屏横放非破坏性引导遮罩）
 */
export function RoomBattleView({
  state, user, connected, retries = 0, chatMessages, eggEvent, duel, audio,
  onChatSend, onEgg, onPauseResume, onCloseRoom, onLeaveRoom, onDebugEnd,
}: RoomBattleViewProps) {
  const room = state.roomState!.room
  const isHost = room.host_id === user?.id
  const hud = useDuelHudSettings()
  const [isPortrait, setIsPortrait] = useState<boolean>(detectPortraitViewport)

  useEffect(() => {
    const syncOrientation = () => {
      setIsPortrait(detectPortraitViewport())
    }
    syncOrientation()
    window.addEventListener('resize', syncOrientation)
    window.addEventListener('orientationchange', syncOrientation)
    return () => {
      window.removeEventListener('resize', syncOrientation)
      window.removeEventListener('orientationchange', syncOrientation)
    }
  }, [])

  return (
    <div className="karuta-touch-surface flex flex-col viewport-h bg-ink-deep overscroll-none select-none">
      <ConnectionBanner connected={connected} retries={retries} />

      <RoomControlBar
        connected={connected}
        roomId={room.id}
        roomCode={room.code}
        isHost={isHost}
        isPaused={state.isPaused}
        isReading={state.status === 'reading'}
        user={user}
        players={state.players}
        duel={duel}
        audio={audio}
        hud={hud}
        onPauseResume={onPauseResume}
        onCloseRoom={onCloseRoom}
        onLeaveRoom={onLeaveRoom}
        onDebugEnd={onDebugEnd}
      />

      {duel.duelState ? (
        <Duel3DArena
          duel={duel}
          roomCards={state.cards}
          currentUserId={user?.id ?? 0}
          isSpectator={state.isSpectator}
          isPaused={state.isPaused}
          audio={audio}
          hud={hud}
        />
      ) : (
        <div className="flex flex-1 items-center justify-center">
          <span className="text-gold/60 font-serif animate-pulse">正在初始化 87×52cm 3D 榻榻米对局…</span>
        </div>
      )}

      <ChatRoom
        messages={chatMessages}
        players={state.players}
        currentUserId={user?.id ?? 0}
        isSpectator={state.isSpectator}
        onSend={onChatSend}
        onEgg={onEgg}
        fabClassName="bottom-16 right-4"
      />
      <EggAnimation event={eggEvent} />

      {/* 竖屏引导遮罩（非破坏性：保持 WebSocket 连接与 3D 场景存活，横屏自动消失） */}
      {isPortrait && (
        <div role="status" aria-live="polite">
          <Scrim tone="modal" className="z-toast pointer-events-none" />
          <div className="fixed inset-0 z-toast flex items-center justify-center p-6 pointer-events-none">
            <div className="karuta-glass-strong rounded-3xl px-7 py-6 text-center shadow-modal border border-gold/45 max-w-xs">
              <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-gold/15 border border-gold/30 text-gold">
                <Smartphone size={24} className="-rotate-90" />
              </div>
              <p className="text-body font-serif font-bold text-gold-light">
                请横屏旋转设备以获得最佳 3D 歌牌体验
              </p>
              <p className="text-tiny text-muted mt-1.5">
                横屏后将自动恢复全景视野，对战连接持续保持在线
              </p>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

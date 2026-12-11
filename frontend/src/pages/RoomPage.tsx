import { useParams } from 'react-router-dom'
import { Button, PageSpinner, EmptyState } from '../components/ui'
import { DuelGameOver } from '../components/DuelGameOver'
import { useAuth } from '../hooks/useAuth'
import { useRoomGame } from '../features/room/useRoomGame'
import { RoomWaitingView } from '../features/room/views/RoomWaitingView'
import { RoomBattleView } from '../features/room/views/RoomBattleView'

/**
 * 1v1 传统 3D 歌牌房间页
 */
export function RoomPage() {
  const { id } = useParams<{ id: string }>()
  const { user } = useAuth()
  const roomId = parseInt(id ?? '0', 10)

  const {
    state, connected, audio, preloadProgress, chatMessages, eggEvent, duel,
    handleChatSend, handleEgg,
    kickPlayer, claimSeat, leaveSeat, kickSeat, setBot,
    pauseResume, closeRoom, leaveRoom, debugEnd, retries,
  } = useRoomGame(roomId, user)

  if (state.loading) {
    return (
      <div className="flex flex-col items-center justify-center py-32 gap-3">
        <PageSpinner text="战场加载中…" />
      </div>
    )
  }

  if (state.error || !state.roomState) {
    const notInRoom = state.errorCode === 'NOT_IN_ROOM'
    return (
      <div className="flex items-center justify-center py-32">
        <EmptyState
          icon={notInRoom ? '🗝️' : '😣'}
          title={notInRoom ? '你还未加入这个房间' : '找不到这个战场'}
          description={notInRoom
            ? '这个房间存在，但你不是它的成员。请通过战友发来的邀请链接加入。'
            : (state.error ?? '这个战场可能已经解散了')}
          action={<Button variant="outline" onClick={leaveRoom}>回到大本营</Button>}
        />
      </div>
    )
  }

  const room = state.roomState.room
  const isHost = room.host_id === (user?.id ?? 0)

  if (state.status === 'end' && duel.duelEndData) {
    return <DuelGameOver data={duel.duelEndData} currentUserId={user?.id ?? 0} roomId={room.id} isHost={isHost} deckId={room.deck_id} />
  }

  if (state.status === 'end') {
    return (
      <div className="flex items-center justify-center py-32">
        <EmptyState
          icon="🏁"
          title="这场对局已经结束"
          description="对局已在别处结束或已过期，没有可回看的结算数据。"
          action={<Button variant="outline" onClick={leaveRoom}>回到大本营</Button>}
        />
      </div>
    )
  }

  if (state.status === 'waiting') {
    return (
      <RoomWaitingView
        room={state.roomState.room}
        players={state.players}
        user={user}
        preloadProgress={preloadProgress}
        duelSeats={duel.duelSeats}
        botDifficulty={duel.botDifficulty}
        chatMessages={chatMessages}
        eggEvent={eggEvent}
        onKick={kickPlayer}
        onClaimSeat={claimSeat}
        onLeaveSeat={leaveSeat}
        onKickSeat={kickSeat}
        onSetBot={setBot}
        onUnlockAudio={() => { audio.ensureCtx() }}
        onChatSend={handleChatSend}
        onEgg={handleEgg}
        onCloseRoom={closeRoom}
        onLeaveRoom={leaveRoom}
      />
    )
  }

  return (
    <RoomBattleView
      state={state}
      user={user}
      connected={connected}
      retries={retries}
      chatMessages={chatMessages}
      eggEvent={eggEvent}
      duel={duel}
      audio={audio}
      onChatSend={handleChatSend}
      onEgg={handleEgg}
      onPauseResume={pauseResume}
      onCloseRoom={closeRoom}
      onLeaveRoom={leaveRoom}
      onDebugEnd={debugEnd}
    />
  )
}

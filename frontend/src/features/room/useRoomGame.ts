import { useCallback, useEffect, useReducer, useRef } from 'react'
import { useNavigate } from 'react-router-dom'
import { api, HttpError } from '../../api/client'
import type { CardDisplayMode, Karuta3DTrackResolution, User, WSEvent } from '../../api/types'
import type { HoverReportEvent, SwipeContactEvent, SwipeTrailReportEvent } from '../../engine3d/types'
import { useRoomSocket } from '../../hooks/useRoomSocket'
import { useToast } from '../../components/ui'
import { paths } from '../../routes/paths'
import { useAudioPreload } from './useAudioPreload'
import { useChat } from './useChat'
import { useDuelState } from './useDuelState'
import { useDuelAudio } from './useDuelAudio'
import { roomReducer, createInitialRoomState } from './roomReducer'
import type { GameResult } from './types'
import { publishUnlocks } from '../achievements/unlockBus'

export type UseRoomGameDuel = ReturnType<typeof useDuelState> & {
  onArrangeMove: (from_slot: number, to_slot: number) => void
  onToggleReady: (ready: boolean) => void
  onSetDeckSize: (deck_size: number) => void
  onSetCardDisplay: (mode: CardDisplayMode) => void
  onConfirmAdjust: () => void
  onSwipeContact: (payload: SwipeContactEvent) => void
  onPointerHover: (payload: HoverReportEvent) => void
  onSwipeTrail: (payload: SwipeTrailReportEvent) => void
  onGiveCard: (card_id: number) => void
}

function buildResolutionBanner(ev: Karuta3DTrackResolution, myId: number) {
  const reveal = `♪ ${ev.reveal_title}${ev.reveal_work ? ` —《${ev.reveal_work}》` : ''}`
  const iWon = ev.winner_user_id === myId
  const marginNote = ev.win_margin_ms > 0
    ? (iWon ? `（险胜对手 ${ev.win_margin_ms}ms）` : `（对手快了 ${ev.win_margin_ms}ms）`)
    : ''

  switch (ev.branch_code) {
    case 'karafuda_none':
      return { title: '空札结束！', reveal, sub: '场上无此牌，无人受罚', tone: 'info' as const }
    case 'karafuda_double_foul':
      return { title: '双方空札误触抵消！', reveal, sub: '两人均被骗出手，惩罚相互抵消', tone: 'info' as const }
    case 'karafuda_single_foul':
      return ev.send_from_user_id === myId
        ? { title: '对手空札误触！', reveal, sub: '请挑选自阵 1 张牌送给对手 (-1)', tone: 'gold' as const }
        : { title: '空札误触犯规！', reveal, sub: '对手将挑选 1 张牌送来 (+1)', tone: 'crimson' as const }
    case 'valid_timeout_pass':
    case 'mirror_timeout_pass':
      return { title: '超时空过！', reveal, sub: '双方均未听出，有效牌保留原地', tone: 'info' as const }
    case 'valid_double_foul':
      return { title: '双方跨阵误触抵消！', reveal, sub: '目标牌保留原地，不送牌', tone: 'info' as const }
    case 'valid_single_foul':
      return ev.send_from_user_id === myId
        ? { title: '对手跨阵误触！', reveal, sub: '目标牌保留，请挑选自阵 1 张牌送出', tone: 'gold' as const }
        : { title: '跨阵误触犯规！', reveal, sub: '目标牌保留，对手将送来 1 张牌', tone: 'crimson' as const }
    case 'valid_solo_hit_own':
    case 'valid_dual_hit_own':
      return iWon
        ? { title: `防守成功! ${marginNote}`, reveal, sub: '精准击飞自阵目标牌 (-1)', tone: 'gold' as const }
        : { title: `对手防守成功! ${marginNote}`, reveal, sub: '对手抢先清空自阵 1 牌', tone: 'crimson' as const }
    case 'valid_solo_hit_enemy':
    case 'valid_dual_hit_enemy':
      return iWon
        ? { title: `攻阵命中! ${marginNote}`, reveal, sub: '请点击【自阵】挑选 1 张牌送给对手', tone: 'gold' as const }
        : { title: `对手抢先攻阵! ${marginNote}`, reveal, sub: '对手即将送来 1 张牌…', tone: 'crimson' as const }
    case 'valid_hit_own_plus_foul':
      return iWon
        ? { title: '守阵 + 对手误触！', reveal, sub: '自阵 -1 且再多送 1 张牌给对手', tone: 'gold' as const }
        : { title: '对手守阵 + 你跨阵误触！', reveal, sub: '对手即将挑选 1 张牌送来', tone: 'crimson' as const }
    case 'valid_hit_enemy_plus_foul':
      return iWon
        ? { title: '攻阵 + 对手误触双连击！', reveal, sub: '叠加送出 2 张自阵牌给对手', tone: 'gold' as const }
        : { title: '对手攻阵 + 你跨阵误触！', reveal, sub: '双重叠加，对手将送来 2 张牌', tone: 'crimson' as const }
    default:
      return iWon
        ? { title: `命中目标! ${marginNote}`, reveal, sub: '自阵移除 1 牌', tone: 'gold' as const }
        : { title: '对手命中目标!', reveal, sub: '对手移除 1 牌', tone: 'crimson' as const }
  }
}

export function useRoomGame(roomId: number, user: User | null) {
  const navigate = useNavigate()
  const toast = useToast()
  const audio = useDuelAudio()

  const [state, dispatch] = useReducer(roomReducer, undefined, createInitialRoomState)
  const stateRef = useRef(state)
  stateRef.current = state

  const { preloadProgress } = useAudioPreload(state.cards, state.status)
  const { chatMessages, eggEvent, onChatMessage, onEggThrow } = useChat()

  const duel = useDuelState()
  const {
    setDuelState, setPhase, setTrackNum, setCountdownSec,
    setCurrentTrack, setLastResolution, setSendPrompt, setAdjustPendingIds, setAdjustEndsAtMs, setDuelEndData,
    setDuelSeats, showBanner, clearBanner, emitFx, setBotDifficulty,
    onSeatUpdate, motionSubRef,
  } = duel

  const duelStateRef = useRef(duel.duelState)
  duelStateRef.current = duel.duelState

  useEffect(() => {
    if (!roomId) return
    api.rooms.get(roomId)
      .then((roomState) => {
        dispatch({ type: 'init', state: roomState, userId: user?.id ?? 0 })
        const players = roomState.players ?? []
        const p1 = players.find(p => p.role === 'duel_p1')
        const p2 = players.find(p => p.role === 'duel_p2')
        setDuelSeats({
          seat1: p1 ? { user_id: p1.user_id, username: p1.username } : null,
          seat2: p2 ? { user_id: p2.user_id, username: p2.username } : null,
        })
        if (roomState.bot_difficulty) setBotDifficulty(roomState.bot_difficulty)
      })
      .catch((e) => dispatch({
        type: 'load_error',
        message: e instanceof Error ? e.message : '加载失败',
        code: e instanceof HttpError && e.status === 403 ? 'NOT_IN_ROOM' : undefined,
      }))
  }, [roomId])

  const toViewerCoords = useCallback((x: number, z: number, zone: string, actorUserId: number) => {
    const ds = duelStateRef.current
    const viewerIsP2 = !!ds && !!user && ds.player2.user_id === user.id
    const actorIsP2 = !!ds && ds.player2.user_id === actorUserId
    const flip = viewerIsP2 !== actorIsP2
    const mappedZone = flip ? (zone === 'self' ? 'enemy' : zone === 'enemy' ? 'self' : '') : zone
    return { x: flip ? -x : x, z: flip ? -z : z, committed_zone: mappedZone }
  }, [user])

  const handleEvent = useCallback((event: WSEvent) => {
    const s = stateRef.current
    switch (event.type) {
      case 'room_state':
        dispatch({ type: 'room_state', state: event.data })
        break
      case 'achievement_unlocked':
        publishUnlocks(event.achievements)
        break
      case 'paused':
        dispatch({ type: 'set_paused', paused: true })
        audio.setPaused(true)
        toast.show('对局已暂停', 'info')
        break
      case 'resumed':
        dispatch({ type: 'set_paused', paused: false })
        audio.setPaused(false)
        toast.show('继续对局', 'info', 1200)
        break
      case 'player_joined': {
        const existed = s.players.some(p => p.user_id === event.user_id)
        dispatch({ type: 'player_joined', roomId, userId: event.user_id, username: event.username, avatarUrl: event.avatar_url, role: event.role })
        if (!existed) toast.show(`${event.username} 加入`, 'info')
        break
      }
      case 'player_offline': {
        const leaving = s.players.find(p => p.user_id === event.user_id)
        dispatch({ type: 'player_offline', userId: event.user_id })
        if (leaving) toast.show(`${leaving.username} 离开`, 'info', 1500)
        break
      }
      case 'chat_message':
        onChatMessage(event)
        break
      case 'egg_throw':
        onEggThrow(event, user?.id === event.target_id)
        break
      case 'room_closed':
        if (s.status === 'end') break
        audio.stopTrack()
        toast.show('战场解散，即将返回', 'info', 3000)
        setTimeout(() => navigate(paths.home()), 2000)
        break
      case 'kicked':
        audio.stopTrack()
        toast.show('你被移出战场', 'fail', 3000)
        setTimeout(() => navigate(paths.home()), 2000)
        break
      case 'seat_update':
        onSeatUpdate(event)
        break
      case 'seat_kicked':
        toast.show('你已被移出席位', 'info', 2000)
        break

      case 'karuta3d_state':
        setDuelState(event.data)
        setPhase(event.data.phase)
        setTrackNum(event.data.track_num)
        setCountdownSec(event.data.phase === 'countdown' ? event.data.countdown_sec : null)
        setAdjustPendingIds(event.data.adjust_pending_ids ?? [])
        setAdjustEndsAtMs(event.data.adjust_ends_at_ms ?? 0)
        if (event.data.bot_difficulty) setBotDifficulty(event.data.bot_difficulty)
        if (s.status !== 'reading') dispatch({ type: 'set_paused', paused: false })
        break

      case 'karuta3d_arrange_update':
        setDuelState(prev => prev ? {
          ...prev,
          deck_size: event.deck_size,
          card_display_mode: event.card_display_mode ?? prev.card_display_mode,
          player1: { ...prev.player1, cards: event.p1_cards, card_count: event.p1_cards.length, ready: event.p1_ready },
          player2: { ...prev.player2, cards: event.p2_cards, card_count: event.p2_cards.length, ready: event.p2_ready },
        } : null)
        break

      case 'karuta3d_phase_change':
        setPhase(event.phase)
        if (event.track_num > 0) setTrackNum(event.track_num)
        if (event.phase !== 'countdown') setCountdownSec(null)
        if (event.phase !== 'post_adjust') {
          setAdjustPendingIds([])
          setAdjustEndsAtMs(0)
        }
        if (event.phase === 'next_prep') {
          audio.stopTrack()
          setSendPrompt(null)
          clearBanner()
        }
        break

      case 'karuta3d_adjust_start':
        setPhase('post_adjust')
        setTrackNum(event.track_num)
        setSendPrompt(null)
        setAdjustPendingIds(event.pending_user_ids ?? [])
        setAdjustEndsAtMs(event.ends_at_ms ?? (Date.now() + (event.timeout_ms ?? 30000)))
        clearBanner()
        break

      case 'karuta3d_adjust_update':
        setAdjustPendingIds(event.pending_user_ids ?? [])
        break

      case 'karuta3d_countdown':
        setPhase('countdown')
        setCountdownSec(event.seconds_left)
        audio.playTick(event.seconds_left === 1)
        audio.preloadTracks(event.preload_tracks)
        break

      case 'karuta3d_track_start':
        setPhase('duel')
        setTrackNum(event.track_num)
        setLastResolution(null)
        setSendPrompt(null)
        clearBanner()
        setCurrentTrack({
          track_num: event.track_num,
          audio_url: event.audio_url,
          round_time: event.round_time,
          ends_at_ms: event.ends_at_ms,
          start_ratio: event.start_ratio,
          started_at_ms: Date.now(),
        })
        emitFx({ kind: 'track_start' })
        audio.playTrack(event.audio_url, event.start_ratio)
        break

      case 'karuta3d_track_resolution': {
        setPhase('verdict_reveal')
        audio.duckMusic(0.35)
        audio.playWhistle()
        setLastResolution(event)
        setDuelState(prev => prev ? {
          ...prev,
          phase: 'verdict_reveal',
          track_num: event.track_num,
          player1: { ...prev.player1, cards: event.p1_cards, card_count: event.p1_count },
          player2: { ...prev.player2, cards: event.p2_cards, card_count: event.p2_count },
        } : null)
        emitFx({ kind: 'resolution', resolution: event })
        const b = buildResolutionBanner(event, user?.id ?? 0)
        if (b.tone === 'gold') audio.playChime()
        else if (b.tone === 'crimson' && event.send_from_user_id !== (user?.id ?? 0)) audio.playFoul()
        showBanner(b.title, b.reveal, b.sub, b.tone, 0)
        break
      }

      case 'karuta3d_send_prompt':
        setPhase('send_pick')
        setSendPrompt(event)
        if (event.from_user_id !== (user?.id ?? 0)) {
          showBanner('对手正在挑选送牌…', '', `对方正在斟酌要送出的牌（剩余 ${event.remaining_count} 张）`, 'crimson', 0)
        } else {
          clearBanner()
        }
        break

      case 'karuta3d_send_flight':
        setPhase('send_flight')
        setSendPrompt(null)
        audio.playWhoosh()
        setDuelState((prev) => {
          if (!prev) return null
          const p1Cards = prev.player1.cards.filter(c => c.id !== event.card_id)
          const p2Cards = prev.player2.cards.filter(c => c.id !== event.card_id)
          if (!event.discarded_overflow && event.card) {
            if (event.to_user_id === prev.player1.user_id) p1Cards.push(event.card)
            else p2Cards.push(event.card)
          }
          return {
            ...prev,
            phase: 'send_flight',
            player1: { ...prev.player1, cards: p1Cards, card_count: event.p1_count },
            player2: { ...prev.player2, cards: p2Cards, card_count: event.p2_count },
          }
        })
        emitFx({ kind: 'send_flight', flight: event })
        if (!event.discarded_overflow && event.to_user_id === (user?.id ?? 0) && event.card) {
          audio.playSnap()
          showBanner('收到罚牌！', `♪ ${event.card.display_text}`, '已落入你阵地高亮空位，请记住位置！', 'crimson', 1200)
        }
        break

      case 'karuta3d_opponent_hover': {
        if (user && event.user_id === user.id) break
        const m = toViewerCoords(event.x, event.z, '', event.user_id)
        motionSubRef.current?.onHover({
          x: m.x,
          z: m.z,
          active: event.active,
          input_type: event.input_type,
        })
        break
      }

      case 'karuta3d_opponent_swipe': {
        if (user && event.user_id === user.id) break
        const firstZ = event.committed_zone
        const sample = toViewerCoords(0, 0, firstZ, event.user_id)
        const mappedPts = event.points.map((pt) => {
          const v = toViewerCoords(pt.x, pt.z, firstZ, event.user_id)
          return { x: v.x, z: v.z, t_ms: pt.t_ms }
        })
        motionSubRef.current?.onSwipe({
          committed_zone: sample.committed_zone,
          points: mappedPts,
          speed_cm_s: event.speed_cm_s,
          is_end: event.is_end,
          input_type: event.input_type,
        })
        break
      }

      case 'karuta3d_game_over': {
        audio.stopTrack()
        setPhase('ended')
        const isWinner = !!user && event.winner_id === user.id
        const isTie = event.winner_id === 0
        if (isWinner) audio.playChime()
        else audio.playFoul()

        const toGrabbed = (cards: typeof event.p1_grabbed_cards) =>
          cards.map(c => ({ id: c.id, display_text: c.display_text, cover_url: c.cover_url, hint_text: c.series ?? '' }))
        const p1Grab = toGrabbed(event.p1_grabbed_cards)
        const p2Grab = toGrabbed(event.p2_grabbed_cards)

        const results: GameResult[] = isTie
          ? [
              { user_id: event.p1_stats.user_id, username: event.p1_stats.username, score: p1Grab.length, rank: 1, grabbed_cards: p1Grab },
              { user_id: event.p2_stats.user_id, username: event.p2_stats.username, score: p2Grab.length, rank: 1, grabbed_cards: p2Grab },
            ]
          : (() => {
              const wP1 = event.winner_id === event.p1_stats.user_id
              return [
                { user_id: wP1 ? event.p1_stats.user_id : event.p2_stats.user_id, username: event.winner_username, score: (wP1 ? p1Grab : p2Grab).length, rank: 1, grabbed_cards: wP1 ? p1Grab : p2Grab },
                { user_id: wP1 ? event.p2_stats.user_id : event.p1_stats.user_id, username: wP1 ? event.p2_stats.username : event.p1_stats.username, score: (wP1 ? p2Grab : p1Grab).length, rank: 2, grabbed_cards: wP1 ? p2Grab : p1Grab },
              ]
            })()
        toast.show(isTie ? '平局' : isWinner ? '清零制胜！' : `${event.winner_username} 获胜`, isWinner ? 'success' : 'info', 4000)
        dispatch({ type: 'game_over', results })
        setDuelEndData({
          winner: event.winner_username,
          winnerId: event.winner_id,
          isTie,
          rounds: event.tracks_played,
          p1: { id: event.p1_stats.user_id, username: event.p1_stats.username, grabbed: event.p1_grabbed_cards, remaining: event.p1_remaining, stats: event.p1_stats },
          p2: { id: event.p2_stats.user_id, username: event.p2_stats.username, grabbed: event.p2_grabbed_cards, remaining: event.p2_remaining, stats: event.p2_stats },
          missedTracks: event.missed_tracks,
        })
        break
      }
    }
  }, [user, roomId, audio, toast.show, navigate, onChatMessage, onEggThrow,
    onSeatUpdate, toViewerCoords, setDuelState, setPhase, setTrackNum,
    setCountdownSec, setCurrentTrack, setLastResolution, setSendPrompt,
    setAdjustPendingIds, setAdjustEndsAtMs,
    setDuelEndData, showBanner, clearBanner, emitFx, setBotDifficulty, motionSubRef])

  const { send, connected, retries } = useRoomSocket(roomId, handleEvent)

  useEffect(() => {
    if (connected && user) dispatch({ type: 'set_online', userId: user.id, online: true })
  }, [connected, user])

  const handleArrangeMove = useCallback((from_slot: number, to_slot: number) => {
    send({ type: 'arrange_move', from_slot, to_slot })
  }, [send])

  const handleToggleReady = useCallback((ready: boolean) => {
    send({ type: 'toggle_ready', ready })
  }, [send])

  const handleSetDeckSize = useCallback((deck_size: number) => {
    send({ type: 'set_deck_size', deck_size })
  }, [send])

  const handleSetCardDisplay = useCallback((card_display_mode: CardDisplayMode) => {
    send({ type: 'set_card_display', card_display_mode })
  }, [send])

  const handleConfirmAdjust = useCallback(() => {
    if (stateRef.current.isSpectator) return
    send({ type: 'confirm_adjust' })
  }, [send])

  const handleSwipeContact = useCallback((payload: SwipeContactEvent) => {
    if (stateRef.current.isSpectator) return
    send({ type: 'swipe_contact', ...payload })
  }, [send])

  const handlePointerHover = useCallback((payload: HoverReportEvent) => {
    if (stateRef.current.isSpectator) return
    send({ type: 'pointer_hover', ...payload })
  }, [send])

  const handleSwipeTrail = useCallback((payload: SwipeTrailReportEvent) => {
    if (stateRef.current.isSpectator) return
    send({ type: 'swipe_trail', ...payload })
  }, [send])

  const handleGiveCard = useCallback((card_id: number) => {
    if (stateRef.current.isSpectator) return
    send({ type: 'give_card', card_id })
    setSendPrompt(null)
  }, [send, setSendPrompt])

  const handleChatSend = useCallback((text: string) => {
    send({ type: 'chat', text })
  }, [send])

  const handleEgg = useCallback((targetId: number) => {
    send({ type: 'egg_throw', target_id: targetId })
  }, [send])

  const kickPlayer = useCallback(async (userId: number) => {
    try { await api.rooms.kick(roomId, userId); dispatch({ type: 'remove_player', userId }) } catch { /* ignore */ }
  }, [roomId])

  const claimSeat = useCallback(async (seat: 1 | 2) => {
    try { await api.rooms.claimSeat(roomId, seat) }
    catch (e) { toast.show(e instanceof Error ? e.message : '入座失败', 'fail') }
  }, [roomId, toast.show])

  const leaveSeat = useCallback(async () => {
    try { await api.rooms.leaveSeat(roomId) } catch { /* ignore */ }
  }, [roomId])

  const kickSeat = useCallback(async (userId: number) => {
    try { await api.rooms.kickFromSeat(roomId, userId) } catch { /* ignore */ }
  }, [roomId])

  const setBot = useCallback(async (enabled: boolean, difficulty?: 'easy' | 'normal' | 'hard') => {
    const res = await api.rooms.setBot(roomId, enabled, difficulty)
    if (res.difficulty === 'easy' || res.difficulty === 'normal' || res.difficulty === 'hard') {
      setBotDifficulty(res.difficulty)
    }
  }, [roomId, setBotDifficulty])

  const pauseResume = useCallback(() => {
    if (!stateRef.current.roomState) return
    if (stateRef.current.isPaused) api.rooms.resume(roomId).catch(() => null)
    else api.rooms.pause(roomId).catch(() => null)
  }, [roomId])

  const closeRoom = useCallback(async () => {
    audio.stopTrack()
    await api.rooms.close(roomId).catch(() => null)
    navigate(paths.home())
  }, [roomId, navigate, audio])

  const leaveRoom = useCallback(() => {
    audio.stopTrack()
    navigate(paths.home())
  }, [navigate, audio])

  const debugEnd = useCallback((results: GameResult[]) => {
    audio.stopTrack()
    dispatch({ type: 'debug_end', results })
    const isHost = stateRef.current.roomState?.room.host_id === user?.id
    const end = isHost ? api.rooms.close(roomId) : api.rooms.forceEnd(roomId)
    void end.catch(() => null)
  }, [roomId, user?.id, audio])

  return {
    state,
    connected,
    retries,
    preloadProgress,
    audio,
    chatMessages,
    eggEvent,
    duel: {
      ...duel,
      onArrangeMove: handleArrangeMove,
      onToggleReady: handleToggleReady,
      onSetDeckSize: handleSetDeckSize,
      onSetCardDisplay: handleSetCardDisplay,
      onConfirmAdjust: handleConfirmAdjust,
      onSwipeContact: handleSwipeContact,
      onPointerHover: handlePointerHover,
      onSwipeTrail: handleSwipeTrail,
      onGiveCard: handleGiveCard,
    },
    handleGiveCard,
    handleChatSend,
    handleEgg,
    kickPlayer,
    claimSeat,
    leaveSeat,
    kickSeat,
    setBot,
    pauseResume,
    closeRoom,
    leaveRoom,
    debugEnd,
  }
}

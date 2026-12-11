package karuta3d

import (
	"math/rand"
	"time"

	"karuta/backend/mask"
	"karuta/backend/model"
)

func (s *Session) dealDeckLocked(size int) {
	if size != 12 {
		size = 25
	}
	s.deckSize = size
	shuffled := append([]*model.Card(nil), s.validCards...)
	rand.Shuffle(len(shuffled), func(i, j int) { shuffled[i], shuffled[j] = shuffled[j], shuffled[i] })
	total := size * 2
	if len(shuffled) < total {
		total = len(shuffled)
		if total >= 2 && total%2 != 0 {
			total--
		}
	}
	half, defSlots := total/2, DefaultSlotsForSize(size)
	board, kara := shuffled[:total], shuffled[total:]
	s.p1Cards, s.p2Cards = make([]int64, 0, half), make([]int64, 0, total-half)
	s.p1Slots, s.p2Slots = make(map[int64]int, half), make(map[int64]int, total-half)
	s.karafudaIDs = make(map[int64]bool, len(kara))
	for i, c := range board {
		if i < half {
			s.p1Cards = append(s.p1Cards, c.ID)
			s.p1Slots[c.ID] = defSlots[i%len(defSlots)]
		} else {
			s.p2Cards = append(s.p2Cards, c.ID)
			s.p2Slots[c.ID] = defSlots[(i-half)%len(defSlots)]
		}
	}
	for _, c := range kara {
		s.karafudaIDs[c.ID] = true
	}
	s.queue = buildBalancedQueue(expandAudioItems(board, s.room), expandAudioItems(kara, s.room))
	s.queuePos = 0
}

func (s *Session) cardListLocked(ids []int64, slots map[int64]int) []CardSnapshot {
	out := make([]CardSnapshot, 0, len(ids))
	for i, id := range ids {
		c := s.cardMap[id]
		if c == nil {
			continue
		}
		sl := i
		if slots != nil {
			if mapped, ok := slots[id]; ok {
				sl = mapped
			}
		}
		var m *mask.CardMask
		if s.masks != nil {
			m = s.masks[id]
		}
		out = append(out, BuildCardSnapshot(c, sl, m))
	}
	return out
}

func (s *Session) pendingAdjustIDsLocked() []int64 {
	out := make([]int64, 0, 2)
	if s.adjustPending[s.player1ID] {
		out = append(out, s.player1ID)
	}
	if s.adjustPending[s.player2ID] {
		out = append(out, s.player2ID)
	}
	return out
}

func (s *Session) snapshotLocked() MatchSnapshot {
	var adjEndMs int64
	if !s.adjustEndsAt.IsZero() {
		adjEndMs = s.adjustEndsAt.UnixMilli()
	}
	return MatchSnapshot{
		RoomID: s.room.ID, Phase: s.phase, DeckSize: s.deckSize, CardDisplayMode: s.cardDisplayMode, CountdownSec: s.countdownSec,
		TrackNum: s.trackNum, RoundTime: s.timings.TrackTimeout.Seconds(),
		ArenaW: ArenaW, ArenaH: ArenaH, CardW: CardW, CardH: CardH, GridRows: GridRows, GridCols: GridCols,
		MaxSwipeDistanceCm: MaxSwipeDistanceCm, SwipeCooldownMs: SwipeCooldownMs,
		BotUserID: s.botUserID, BotDifficulty: s.botDifficulty,
		PendingSendFromID: s.sendFromID, PendingSendCount: s.sendRemaining,
		AdjustPendingIDs: s.pendingAdjustIDsLocked(), AdjustEndsAtMs: adjEndMs,
		Player1: PlayerSnapshot{UserID: s.player1ID, Username: s.player1Name, Cards: s.cardListLocked(s.p1Cards, s.p1Slots), CardCount: len(s.p1Cards), Ready: s.p1Ready, Hits: s.p1Stats.hits, Fouls: s.p1Stats.fouls, FastestMs: s.p1Stats.fastestMs},
		Player2: PlayerSnapshot{UserID: s.player2ID, Username: s.player2Name, Cards: s.cardListLocked(s.p2Cards, s.p2Slots), CardCount: len(s.p2Cards), Ready: s.p2Ready, Hits: s.p2Stats.hits, Fouls: s.p2Stats.fouls, FastestMs: s.p2Stats.fastestMs},
	}
}

func (s *Session) preloadsLocked(limit int) []TrackPreload {
	out := make([]TrackPreload, 0, limit)
	for i := s.queuePos; i < len(s.queue) && len(out) < limit; i++ {
		out = append(out, TrackPreload{TrackIndex: i + 1, AudioURL: s.queue[i].AudioURL, StartRatio: s.queue[i].StartRatio})
	}
	return out
}

func (s *Session) broadcastArrangeUpdateLocked() ArrangeUpdateEvent {
	return ArrangeUpdateEvent{
		Type: "karuta3d_arrange_update", DeckSize: s.deckSize, CardDisplayMode: s.cardDisplayMode,
		P1Cards: s.cardListLocked(s.p1Cards, s.p1Slots), P2Cards: s.cardListLocked(s.p2Cards, s.p2Slots),
		P1Ready: s.p1Ready, P2Ready: s.p2Ready,
	}
}

func (s *Session) drawNextItemLocked() *AudioItem {
	for s.queuePos < len(s.queue) {
		cand := s.queue[s.queuePos]
		s.queuePos++
		if s.karafudaIDs[cand.CardID] || containsID(s.p1Cards, cand.CardID) || containsID(s.p2Cards, cand.CardID) {
			return cand
		}
	}
	active := make([]*model.Card, 0, len(s.p1Cards)+len(s.p2Cards))
	for _, id := range append(append([]int64{}, s.p1Cards...), s.p2Cards...) {
		if c := s.cardMap[id]; c != nil {
			active = append(active, c)
		}
	}
	if len(active) == 0 {
		return nil
	}
	s.queue = buildBalancedQueue(expandAudioItems(active, s.room), nil)
	s.queuePos = 1
	return s.queue[0]
}

// SendStateToClient 为断线重连或观战者下发全量快照与当前阶段上下文。
func (s *Session) SendStateToClient(userID int64) {
	s.mu.Lock()
	snap := s.snapshotLocked()
	phase, cSec, pre := s.phase, s.countdownSec, s.preloadsLocked(3)
	track, tEnd := s.currentTrack, s.trackEnd
	sendFrom, sendTo, sendRem, sendReason := s.sendFromID, s.sendToID, s.sendRemaining, s.sendReason
	var sendCards []int64
	var recFull bool
	if sendFrom == s.player1ID {
		sendCards = append([]int64(nil), s.p1Cards...)
		recFull = FindFreeSlot(BuildUsedSlotSet(s.p2Slots)) == -1
	} else if sendFrom == s.player2ID {
		sendCards = append([]int64(nil), s.p2Cards...)
		recFull = FindFreeSlot(BuildUsedSlotSet(s.p1Slots)) == -1
	}
	s.mu.Unlock()

	s.broadcaster.SendToUser(userID, StateEvent{Type: "karuta3d_state", Data: snap})
	if phase == PhaseCountdown {
		s.broadcaster.SendToUser(userID, CountdownEvent{Type: "karuta3d_countdown", SecondsLeft: cSec, PreloadTracks: pre})
	} else if phase == PhaseDuel && track != nil {
		s.broadcaster.SendToUser(userID, TrackStartEvent{
			Type: "karuta3d_track_start", TrackNum: snap.TrackNum, AudioURL: track.AudioURL,
			RoundTime: s.timings.TrackTimeout.Seconds(), ServerNowMs: time.Now().UnixMilli(),
			EndsAtMs: tEnd.UnixMilli(), StartRatio: track.StartRatio,
		})
	} else if phase == PhaseSendPick && userID == sendFrom {
		s.broadcaster.SendToUser(userID, SendPromptEvent{
			Type: "karuta3d_send_prompt", FromUserID: sendFrom, ToUserID: sendTo,
			RemainingCount: sendRem, Reason: sendReason, TimeoutMs: s.timings.SendPickTimeout.Milliseconds(),
			SelectableCardIDs: sendCards, ReceiverFull: recFull,
		})
	} else if phase == PhasePostAdjust && len(snap.AdjustPendingIDs) > 0 {
		s.broadcaster.SendToUser(userID, AdjustStartEvent{
			Type: "karuta3d_adjust_start", TrackNum: snap.TrackNum,
			PendingUserIDs: snap.AdjustPendingIDs, TimeoutMs: s.timings.PostAdjustTimeout.Milliseconds(),
			EndsAtMs: snap.AdjustEndsAtMs,
		})
	}
}

func (s *Session) applySendLocked(fromID, toID, cardID int64, remAfter int) SendFlightEvent {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.phase = PhaseSendFlight
	if fromID == s.player1ID {
		s.p1Cards = removeID(s.p1Cards, cardID)
		delete(s.p1Slots, cardID)
	} else {
		s.p2Cards = removeID(s.p2Cards, cardID)
		delete(s.p2Slots, cardID)
	}
	var toSlot int
	if toID == s.player1ID {
		toSlot = FindFreeSlot(BuildUsedSlotSet(s.p1Slots))
		if toSlot >= 0 {
			s.p1Slots[cardID] = toSlot
			s.p1Cards = append(s.p1Cards, cardID)
		}
	} else {
		toSlot = FindFreeSlot(BuildUsedSlotSet(s.p2Slots))
		if toSlot >= 0 {
			s.p2Slots[cardID] = toSlot
			s.p2Cards = append(s.p2Cards, cardID)
		}
	}
	var snap *CardSnapshot
	if c := s.cardMap[cardID]; c != nil {
		var m *mask.CardMask
		if s.masks != nil {
			m = s.masks[cardID]
		}
		cs := BuildCardSnapshot(c, max(0, toSlot), m)
		snap = &cs
	}
	return SendFlightEvent{
		Type: "karuta3d_send_flight", FromUserID: fromID, ToUserID: toID, CardID: cardID,
		ToSlot: toSlot, Card: snap, DiscardedOverflow: toSlot < 0,
		RemainingCount: remAfter, P1Count: len(s.p1Cards), P2Count: len(s.p2Cards),
	}
}

func (s *Session) finishMatch(reason string) {
	s.mu.Lock()
	s.phase = PhaseEnded
	snap := s.snapshotLocked()
	p1Grab, p2Grab := s.cardListLocked(s.p1Grabbed, nil), s.cardListLocked(s.p2Grabbed, nil)
	missed := append([]MissedTrack(nil), s.missedTracks...)
	g1, g2 := append([]int64(nil), s.p1Grabbed...), append([]int64(nil), s.p2Grabbed...)
	fb := make(map[int64]bool, len(s.firstBlood))
	for k, v := range s.firstBlood {
		fb[k] = v
	}
	s.mu.Unlock()

	var winnerID int64
	var winnerName string
	switch reason {
	case "player1_win":
		winnerID, winnerName = s.player1ID, s.player1Name
	case "player2_win":
		winnerID, winnerName = s.player2ID, s.player2Name
	default:
		if snap.Player1.CardCount < snap.Player2.CardCount {
			winnerID, winnerName = s.player1ID, s.player1Name
		} else if snap.Player2.CardCount < snap.Player1.CardCount {
			winnerID, winnerName = s.player2ID, s.player2Name
		}
	}
	s.broadcaster.Broadcast(PhaseChangeEvent{Type: "karuta3d_phase_change", Phase: PhaseEnded, TrackNum: snap.TrackNum})
	s.broadcaster.Broadcast(GameOverEvent{
		Type: "karuta3d_game_over", Reason: reason, WinnerID: winnerID, WinnerUsername: winnerName,
		TracksPlayed: snap.TrackNum, P1Stats: snap.Player1, P2Stats: snap.Player2,
		P1GrabbedCards: p1Grab, P2GrabbedCards: p2Grab,
		P1Remaining: snap.Player1.Cards, P2Remaining: snap.Player2.Cards, MissedTracks: missed,
	})
	s.broadcaster.OnMatchEnded(winnerID, g1, g2, fb)
}

func (s *Session) checkWinCondition() (bool, string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if len(s.p1Cards) == 0 {
		return true, "player1_win"
	}
	if len(s.p2Cards) == 0 {
		return true, "player2_win"
	}
	if s.room.DuelMaxRounds > 0 && s.trackNum >= s.room.DuelMaxRounds {
		return true, "max_rounds"
	}
	return false, ""
}

func (s *Session) checkPauseAndWin() bool {
	select {
	case <-s.stopCh:
		return false
	case <-s.pauseCh:
		s.mu.Lock()
		s.paused = true
		s.mu.Unlock()
		s.broadcaster.Broadcast(map[string]any{"type": "paused"})
		select {
		case <-s.resumeCh:
			s.mu.Lock()
			s.paused = false
			s.mu.Unlock()
			s.broadcaster.Broadcast(map[string]any{"type": "resumed"})
		case <-s.stopCh:
			return false
		}
	default:
	}
	if won, reason := s.checkWinCondition(); won {
		s.finishMatch(reason)
		return false
	}
	return true
}

func containsID(ids []int64, target int64) bool {
	for _, id := range ids {
		if id == target {
			return true
		}
	}
	return false
}

func removeID(ids []int64, target int64) []int64 {
	out := make([]int64, 0, len(ids))
	for _, id := range ids {
		if id != target {
			out = append(out, id)
		}
	}
	return out
}

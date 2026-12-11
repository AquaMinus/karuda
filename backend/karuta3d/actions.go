package karuta3d

import "time"

func normalizeInputType(raw string) string {
	switch raw {
	case "mouse", "touch":
		return raw
	case "pen":
		return "touch"
	default:
		return ""
	}
}

// ForwardPointerHover 无锁透传对手悬停手掌坐标，绝不阻塞裁判锁。
func (s *Session) ForwardPointerHover(userID int64, p PointerHoverPayload) {
	if userID != s.player1ID && userID != s.player2ID {
		return
	}
	s.broadcaster.Broadcast(OpponentHoverEvent{
		Type: "karuta3d_opponent_hover", UserID: userID,
		X: p.X, Z: p.Z, Active: p.Active, InputType: normalizeInputType(p.InputType),
	})
}

// ForwardSwipeTrail 无锁透传对手刀光分段轨迹，绝不阻塞裁判锁。
func (s *Session) ForwardSwipeTrail(userID int64, p SwipeTrailPayload) {
	if userID != s.player1ID && userID != s.player2ID {
		return
	}
	s.broadcaster.Broadcast(OpponentSwipeEvent{
		Type: "karuta3d_opponent_swipe", UserID: userID,
		CommittedZone: p.CommittedZone, Points: p.Points, SpeedCmS: p.SpeedCmS, IsEnd: p.IsEnd,
		InputType: normalizeInputType(p.InputType),
	})
}

// HandleArrangeMove 处理自由布阵期或战后调整期（仅限牌河变动方）48 槽位内的移牌与对调。
func (s *Session) HandleArrangeMove(userID int64, fromSlot, toSlot int) {
	if fromSlot < 0 || fromSlot >= TotalSlotsPerSide || toSlot < 0 || toSlot >= TotalSlotsPerSide || fromSlot == toSlot {
		return
	}
	s.mu.Lock()
	var slots map[int64]int
	switch s.phase {
	case PhaseArranging:
		if userID == s.player1ID && !s.p1Ready {
			slots = s.p1Slots
		} else if userID == s.player2ID && !s.p2Ready {
			slots = s.p2Slots
		}
	case PhasePostAdjust:
		if s.adjustPending[userID] {
			if userID == s.player1ID {
				slots = s.p1Slots
			} else if userID == s.player2ID {
				slots = s.p2Slots
			}
		}
	}
	if slots == nil {
		s.mu.Unlock()
		return
	}
	var fromID, toID int64
	for cid, sl := range slots {
		if sl == fromSlot {
			fromID = cid
		} else if sl == toSlot {
			toID = cid
		}
	}
	if fromID == 0 {
		s.mu.Unlock()
		return
	}
	slots[fromID] = toSlot
	if toID != 0 {
		slots[toID] = fromSlot
	}
	upd := s.broadcastArrangeUpdateLocked()
	s.mu.Unlock()
	s.broadcaster.Broadcast(upd)
}

// HandleSetDeckSize 允许房主在无人锁定时切换 25 张经典或 12 张速战牌局。
func (s *Session) HandleSetDeckSize(userID int64, deckSize int) {
	if userID != s.room.HostID || (deckSize != 12 && deckSize != 25) {
		return
	}
	s.mu.Lock()
	if s.phase != PhaseArranging || s.p1Ready || s.p2Ready {
		s.mu.Unlock()
		return
	}
	s.dealDeckLocked(deckSize)
	snap, upd := s.snapshotLocked(), s.broadcastArrangeUpdateLocked()
	s.mu.Unlock()
	s.broadcaster.Broadcast(StateEvent{Type: "karuta3d_state", Data: snap})
	s.broadcaster.Broadcast(upd)
}

// HandleSetCardDisplay 允许房主在无人锁定时切换纯图/图+底栏歌名卡面模式。
func (s *Session) HandleSetCardDisplay(userID int64, mode string) {
	if userID != s.room.HostID {
		return
	}
	normalized := NormalizeCardDisplayMode(mode)
	s.mu.Lock()
	if s.phase != PhaseArranging || s.p1Ready || s.p2Ready {
		s.mu.Unlock()
		return
	}
	s.cardDisplayMode = normalized
	s.room.DuelCardDisplay = normalized
	snap, upd := s.snapshotLocked(), s.broadcastArrangeUpdateLocked()
	s.mu.Unlock()
	s.broadcaster.Broadcast(StateEvent{Type: "karuta3d_state", Data: snap})
	s.broadcaster.Broadcast(upd)
}

// HandleConfirmAdjust 处理战后调整期（post_adjust）点击「确定」，双方均确认后立即恢复下一首。
func (s *Session) HandleConfirmAdjust(userID int64) {
	s.mu.Lock()
	if s.phase != PhasePostAdjust || !s.adjustPending[userID] {
		s.mu.Unlock()
		return
	}
	delete(s.adjustPending, userID)
	pending := s.pendingAdjustIDsLocked()
	allDone := len(pending) == 0
	s.mu.Unlock()

	s.broadcaster.Broadcast(AdjustUpdateEvent{Type: "karuta3d_adjust_update", PendingUserIDs: pending})
	if allDone {
		select {
		case s.adjustDoneCh <- struct{}{}:
		default:
		}
	}
}

// HandleToggleReady 处理准备/取消准备切换；含 Bot 时自动配合就绪并进入 5 秒倒计时。
func (s *Session) HandleToggleReady(userID int64, ready bool) {
	s.mu.Lock()
	if s.phase != PhaseArranging {
		s.mu.Unlock()
		return
	}
	if userID == s.player1ID {
		s.p1Ready = ready
	} else if userID == s.player2ID {
		s.p2Ready = ready
	} else {
		s.mu.Unlock()
		return
	}
	both := s.p1Ready && s.p2Ready
	if both {
		s.phase = PhaseCountdown
	}
	hasBot := s.botUserID != 0 && ready && !both
	upd := s.broadcastArrangeUpdateLocked()
	s.mu.Unlock()
	s.broadcaster.Broadcast(upd)
	if both {
		s.arrangeOnce.Do(func() { close(s.arrangeDoneCh) })
		return
	}
	if hasBot {
		time.AfterFunc(s.timings.BotReadyDelay, s.triggerBotReady)
	}
}

// HandleSwipeContact 评估实体碰牌触碰并开启/缩紧静默观察窗（窗内零剧透）。
func (s *Session) HandleSwipeContact(userID int64, p SwipeContactPayload) {
	if p.CardID <= 0 {
		return
	}
	s.mu.Lock()
	if s.phase != PhaseDuel || s.paused || s.currentTrack == nil {
		s.mu.Unlock()
		return
	}
	var lockPtr *ActorLock
	var dirPtr *Vec2XZ
	if userID == s.player1ID {
		lockPtr, dirPtr = &s.p1Lock, &s.p1LastDir
	} else if userID == s.player2ID {
		lockPtr, dirPtr = &s.p2Lock, &s.p2LastDir
	} else {
		s.mu.Unlock()
		return
	}
	if lockPtr.Status != LockNone {
		s.mu.Unlock()
		return
	}
	dirPtr.X, dirPtr.Z = p.DirX, p.DirZ
	inP1, inP2 := containsID(s.p1Cards, p.CardID), containsID(s.p2Cards, p.CardID)
	if !inP1 && !inP2 {
		s.mu.Unlock()
		return
	}
	pres := s.currentPresenceLocked()
	var nextStatus LockStatus
	if pres == PresenceKarafuda {
		nextStatus = LockFoul
	} else if p.CardID == s.currentTrack.CardID {
		nextStatus = LockHit
	} else if (pres == PresenceP1Only && inP2) || (pres == PresenceP2Only && inP1) {
		nextStatus = LockFoul
	} else {
		s.mu.Unlock()
		return
	}

	now := time.Now()
	srvMs := now.Sub(s.trackStart).Milliseconds()
	if srvMs < 1 {
		srvMs = 1
	}
	hitMs := srvMs
	if p.ClientElapsedMs >= 1 && p.ClientElapsedMs <= srvMs+150 && p.ClientElapsedMs >= srvMs-600 {
		hitMs = p.ClientElapsedMs
	}
	lockPtr.Status, lockPtr.HitAtMs = nextStatus, hitMs
	bothLocked := s.p1Lock.Status != LockNone && s.p2Lock.Status != LockNone
	s.obsDeadline = ComputeObservationDeadline(s.obsActive, s.obsDeadline, now, nextStatus, bothLocked, s.trackEnd, s.timings)
	s.obsActive = true
	s.mu.Unlock()
	select {
	case s.obsUpdatedCh <- struct{}{}:
	default:
	}
}

func (s *Session) HandleGiveCard(userID, cardID int64) {
	s.mu.Lock()
	ok := s.phase == PhaseSendPick && userID == s.sendFromID && cardID > 0
	s.mu.Unlock()
	if ok {
		select {
		case s.giveCh <- cardID:
		default:
		}
	}
}

func (s *Session) SkipCard() {
	select {
	case s.skipCh <- struct{}{}:
	default:
	}
}
func (s *Session) Pause() {
	select {
	case s.pauseCh <- struct{}{}:
	default:
	}
}
func (s *Session) Resume() {
	select {
	case s.resumeCh <- struct{}{}:
	default:
	}
}
func (s *Session) Stop() { s.stopOnce.Do(func() { close(s.stopCh) }) }

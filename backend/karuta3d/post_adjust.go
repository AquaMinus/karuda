package karuta3d

import "time"

func copyIDSet(ids []int64) map[int64]bool {
	out := make(map[int64]bool, len(ids))
	for _, id := range ids {
		out[id] = true
	}
	return out
}

func sameCardSet(before map[int64]bool, after []int64) bool {
	if len(before) != len(after) {
		return false
	}
	for _, id := range after {
		if !before[id] {
			return false
		}
	}
	return true
}

func (s *Session) changedPlayerIDsLocked(beforeP1, beforeP2 map[int64]bool) []int64 {
	s.mu.Lock()
	defer s.mu.Unlock()
	var changed []int64
	if !sameCardSet(beforeP1, s.p1Cards) {
		changed = append(changed, s.player1ID)
	}
	if !sameCardSet(beforeP2, s.p2Cards) {
		changed = append(changed, s.player2ID)
	}
	return changed
}

// runPostAdjust 结算后当牌河发生增减时，给予变动方最多 30 秒整阵时间，全部确认即刻恢复对局。
func (s *Session) runPostAdjust(changedIDs []int64, trackNum int) bool {
	if s.timings.PostAdjustTimeout <= 0 || len(changedIDs) == 0 {
		return true
	}
	for len(s.adjustDoneCh) > 0 {
		<-s.adjustDoneCh
	}

	now := time.Now()
	endsAt := now.Add(s.timings.PostAdjustTimeout)

	s.mu.Lock()
	s.phase = PhasePostAdjust
	s.currentTrack = nil
	s.adjustEndsAt = endsAt
	s.adjustPending = make(map[int64]bool, len(changedIDs))
	for _, uid := range changedIDs {
		s.adjustPending[uid] = true
	}
	pending := s.pendingAdjustIDsLocked()
	botPending := s.botUserID != 0 && s.adjustPending[s.botUserID]
	s.mu.Unlock()

	if len(pending) == 0 {
		return true
	}

	s.broadcaster.Broadcast(PhaseChangeEvent{Type: "karuta3d_phase_change", Phase: PhasePostAdjust, TrackNum: trackNum})
	s.broadcaster.Broadcast(AdjustStartEvent{
		Type:           "karuta3d_adjust_start",
		TrackNum:       trackNum,
		PendingUserIDs: pending,
		TimeoutMs:      s.timings.PostAdjustTimeout.Milliseconds(),
		EndsAtMs:       endsAt.UnixMilli(),
	})

	if botPending {
		delay := minDuration(650*time.Millisecond, s.timings.PostAdjustTimeout/4)
		time.AfterFunc(delay, func() { s.HandleConfirmAdjust(s.botUserID) })
	}

	timer := time.NewTimer(s.timings.PostAdjustTimeout)
	defer timer.Stop()

	done := true
	select {
	case <-s.stopCh:
		done = false
	case <-s.adjustDoneCh:
	case <-timer.C:
	}

	s.mu.Lock()
	s.adjustPending = make(map[int64]bool)
	s.adjustEndsAt = time.Time{}
	s.mu.Unlock()
	return done
}

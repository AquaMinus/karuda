package karuta3d

import (
	"math"
	"math/rand"
	"time"
)

func (s *Session) triggerBotReady() {
	s.mu.Lock()
	if s.phase != PhaseArranging {
		s.mu.Unlock()
		return
	}
	humanReady := (s.botUserID == s.player2ID && s.p1Ready) || (s.botUserID == s.player1ID && s.p2Ready)
	if !humanReady {
		s.mu.Unlock()
		return
	}
	if s.botUserID == s.player1ID {
		s.p1Ready = true
	} else {
		s.p2Ready = true
	}
	s.phase = PhaseCountdown
	upd := s.broadcastArrangeUpdateLocked()
	s.mu.Unlock()
	s.broadcaster.Broadcast(upd)
	s.arrangeOnce.Do(func() { close(s.arrangeDoneCh) })
}

func (s *Session) runBotForTrack(targetCardID int64, cancelCh <-chan struct{}) {
	minMs, maxMs, foulProb := 2300, 4200, 0.14
	switch s.botDifficulty {
	case "easy":
		minMs, maxMs, foulProb = 3800, 6600, 0.22
	case "hard":
		minMs, maxMs, foulProb = 1350, 2300, 0.08
	}
	delay := time.Duration(minMs+rand.Intn(maxMs-minMs+1)) * time.Millisecond
	if s.timings.TrackTimeout < 2*time.Second {
		delay = minDuration(delay, s.timings.TrackTimeout/2)
	}
	t := time.NewTimer(delay)
	defer t.Stop()
	select {
	case <-cancelCh:
		return
	case <-s.stopCh:
		return
	case <-t.C:
	}

	s.mu.Lock()
	var pickID int64
	var isEnemySlot bool
	var pickSlot int
	if containsID(s.p1Cards, targetCardID) {
		pickID, isEnemySlot, pickSlot = targetCardID, s.botUserID == s.player2ID, s.p1Slots[targetCardID]
	} else if containsID(s.p2Cards, targetCardID) {
		pickID, isEnemySlot, pickSlot = targetCardID, s.botUserID == s.player1ID, s.p2Slots[targetCardID]
	} else if rand.Float64() < foulProb {
		all := append(append([]int64{}, s.p1Cards...), s.p2Cards...)
		if len(all) > 0 {
			pickID = all[rand.Intn(len(all))]
			isEnemySlot = (s.botUserID == s.player2ID && containsID(s.p1Cards, pickID)) || (s.botUserID == s.player1ID && containsID(s.p2Cards, pickID))
			if containsID(s.p1Cards, pickID) {
				pickSlot = s.p1Slots[pickID]
			} else {
				pickSlot = s.p2Slots[pickID]
			}
		}
	}
	s.mu.Unlock()
	if pickID == 0 {
		return
	}
	cx, cz := SlotCenterXZ(pickSlot, isEnemySlot)
	zone := "self"
	if isEnemySlot {
		zone = "enemy"
	}
	ang := (rand.Float64() - 0.5) * 0.8
	dx, dz := math.Sin(ang), math.Cos(ang)
	nowMs := time.Now().UnixMilli()
	s.ForwardSwipeTrail(s.botUserID, SwipeTrailPayload{
		CommittedZone: zone, SpeedCmS: 135, IsEnd: true,
		Points: []TrailPoint{{X: cx - dx*7, Z: cz - dz*7, TMs: nowMs}, {X: cx + dx*7, Z: cz + dz*7, TMs: nowMs + 140}},
	})
	s.HandleSwipeContact(s.botUserID, SwipeContactPayload{CardID: pickID, TouchZone: zone, DirX: dx, DirZ: dz})
}

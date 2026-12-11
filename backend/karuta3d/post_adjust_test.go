package karuta3d

import (
	"fmt"
	"testing"
	"time"

	"karuta/backend/model"
)

func makePostAdjustDeck(n int) []*model.Card {
	cards := make([]*model.Card, 0, n)
	for i := 1; i <= n; i++ {
		cards = append(cards, &model.Card{
			ID:          int64(i),
			DisplayText: fmt.Sprintf("Card_%d", i),
			Series:      fmt.Sprintf("Anime_%d", i),
			AudioPath:   fmt.Sprintf("audio/%d.mp3", i),
		})
	}
	return cards
}

func TestPostAdjustChangedOnlyAndConfirmResumes(t *testing.T) {
	b := newRecordingBroadcaster()
	timings := DefaultTimingConfig(2)
	timings.CountdownSec = 0
	timings.CountdownStep = time.Millisecond
	timings.TrackTimeout = 2 * time.Second
	timings.HitWindow = 10 * time.Millisecond
	timings.FoulWindow = 10 * time.Millisecond
	timings.BothLockedCap = 5 * time.Millisecond
	timings.VerdictReveal = 15 * time.Millisecond
	timings.SendPickTimeout = 50 * time.Millisecond
	timings.SendFlight = 15 * time.Millisecond
	timings.PostAdjustTimeout = 4 * time.Second
	timings.NextPrep = 10 * time.Millisecond

	s := NewSession(SessionConfig{
		Room: &model.Room{
			ID: 88, HostID: 1, DuelTotalCards: 24, DuelRoundTime: 2, DuelCardDisplay: "image_text",
		},
		Cards:       makePostAdjustDeck(30),
		Player1ID:   1,
		Player1Name: "alice",
		Player2ID:   2,
		Player2Name: "bob",
		Broadcaster: b,
		Timings:     &timings,
	})
	defer s.Stop()

	// 验证初始模式读取与切换
	s.mu.Lock()
	if s.cardDisplayMode != "image_text" {
		t.Fatalf("cardDisplayMode=%s want image_text", s.cardDisplayMode)
	}
	s.mu.Unlock()
	s.HandleSetCardDisplay(1, "image_only")

	done := make(chan struct{})
	go func() {
		s.Run()
		close(done)
	}()

	s.HandleToggleReady(1, true)
	s.HandleToggleReady(2, true)

	// 等待第一首发歌，挑一张在 P1 自阵但不在队列当前或直接抽一张自阵卡作为命中模拟：
	ev1 := b.waitTrackStart(t, 2*time.Second)
	s.mu.Lock()
	targetID := int64(0)
	var selfCards []int64
	if s.currentTrack != nil {
		targetID = s.currentTrack.CardID
	}
	for _, cid := range s.p1Cards {
		selfCards = append(selfCards, cid)
	}
	inP1 := containsID(s.p1Cards, targetID)
	inP2 := containsID(s.p2Cards, targetID)
	s.mu.Unlock()

	if inP1 && !inP2 {
		// P1 命中自阵，仅 P1 牌河少 1 张（P2 不变），确认只让 P1 进入 post_adjust
		s.HandleSwipeContact(1, SwipeContactPayload{CardID: targetID, TouchZone: "self", DirX: 1, DirZ: 0, ClientElapsedMs: 5})
	} else if len(selfCards) > 0 {
		// 若是空札或敌阵卡，P1 碰自阵卡也可触发变化（要么命中要么送牌）
		s.HandleSwipeContact(1, SwipeContactPayload{CardID: selfCards[0], TouchZone: "self", DirX: 1, DirZ: 0, ClientElapsedMs: 5})
	}

	// 等待进入 AdjustStartEvent
	deadline := time.Now().Add(3 * time.Second)
	var adj AdjustStartEvent
	for time.Now().Before(deadline) {
		b.mu.Lock()
		for _, e := range b.events {
			if a, ok := e.(AdjustStartEvent); ok {
				adj = a
				break
			}
		}
		b.mu.Unlock()
		if adj.TrackNum == ev1.TrackNum && len(adj.PendingUserIDs) > 0 {
			break
		}
		time.Sleep(10 * time.Millisecond)
	}
	if len(adj.PendingUserIDs) == 0 {
		t.Fatalf("expected AdjustStartEvent with pending user IDs, got none")
	}

	// 处于 post_adjust 时，待调整方可以在自己的 48 槽位里移牌
	s.mu.Lock()
	uid := adj.PendingUserIDs[0]
	var moveFrom, moveTo int
	slots := s.p1Slots
	if uid == 2 {
		slots = s.p2Slots
	}
	used := BuildUsedSlotSet(slots)
	for _, sl := range slots {
		moveFrom = sl
		break
	}
	moveTo = FindFreeSlot(used)
	s.mu.Unlock()
	if moveTo >= 0 {
		s.HandleArrangeMove(uid, moveFrom, moveTo)
	}

	// 所有待调整方按「确定」后，应远早于 4s 超时立即推进到第 2 首
	startConfirm := time.Now()
	for _, pid := range adj.PendingUserIDs {
		s.HandleConfirmAdjust(pid)
	}

	// 等待 Track 2 开始
	deadline2 := time.Now().Add(2 * time.Second)
	var sawTrack2 bool
	for time.Now().Before(deadline2) {
		b.mu.Lock()
		for _, e := range b.events {
			if ts, ok := e.(TrackStartEvent); ok && ts.TrackNum == 2 {
				sawTrack2 = true
				break
			}
		}
		b.mu.Unlock()
		if sawTrack2 {
			break
		}
		time.Sleep(10 * time.Millisecond)
	}
	if !sawTrack2 {
		t.Fatalf("expected Track 2 immediately after all players confirmed post_adjust")
	}
	if elapsed := time.Since(startConfirm); elapsed > 1500*time.Millisecond {
		t.Fatalf("confirm took %v, expected immediate resume (<1.5s)", elapsed)
	}
}

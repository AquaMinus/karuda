package karuta3d

import (
	"encoding/json"
	"fmt"
	"strings"
	"sync"
	"testing"
	"time"

	"karuta/backend/model"
)

type recordingBroadcaster struct {
	mu      sync.Mutex
	events  []any
	userEvs map[int64][]any
	ended   chan int64
}

func newRecordingBroadcaster() *recordingBroadcaster {
	return &recordingBroadcaster{userEvs: make(map[int64][]any), ended: make(chan int64, 1)}
}

func (b *recordingBroadcaster) Broadcast(v any) {
	b.mu.Lock()
	defer b.mu.Unlock()
	b.events = append(b.events, v)
}

func (b *recordingBroadcaster) SendToUser(userID int64, v any) {
	b.mu.Lock()
	defer b.mu.Unlock()
	b.userEvs[userID] = append(b.userEvs[userID], v)
}

func (b *recordingBroadcaster) OnMatchEnded(winnerID int64, _, _ []int64, _ map[int64]bool) {
	select {
	case b.ended <- winnerID:
	default:
	}
}

func (b *recordingBroadcaster) waitTrackStart(t *testing.T, timeout time.Duration) TrackStartEvent {
	t.Helper()
	deadline := time.Now().Add(timeout)
	seen := 0
	for time.Now().Before(deadline) {
		b.mu.Lock()
		for seen < len(b.events) {
			if ev, ok := b.events[seen].(TrackStartEvent); ok {
				b.mu.Unlock()
				return ev
			}
			seen++
		}
		b.mu.Unlock()
		time.Sleep(5 * time.Millisecond)
	}
	t.Fatal("timed out waiting for TrackStartEvent")
	return TrackStartEvent{}
}

func (b *recordingBroadcaster) allRawJSON() []string {
	b.mu.Lock()
	defer b.mu.Unlock()
	out := make([]string, 0, len(b.events))
	for _, ev := range b.events {
		raw, _ := json.Marshal(ev)
		out = append(out, string(raw))
	}
	return out
}

func makeCards(n int) []*model.Card {
	out := make([]*model.Card, 0, n)
	for i := 1; i <= n; i++ {
		out = append(out, &model.Card{
			ID:          int64(i),
			DisplayText: fmt.Sprintf("Track_%d", i),
			Series:      fmt.Sprintf("Anime_%d", i),
			AudioPath:   fmt.Sprintf("audio/%d.mp3", i),
			CoverPath:   fmt.Sprintf("covers/%d.jpg", i),
		})
	}
	return out
}

func fastTimings() *TimingConfig {
	return &TimingConfig{
		CountdownSec:    2,
		CountdownStep:   15 * time.Millisecond,
		TrackTimeout:    400 * time.Millisecond,
		HitWindow:       60 * time.Millisecond,
		FoulWindow:      120 * time.Millisecond,
		BothLockedCap:   25 * time.Millisecond,
		VerdictReveal:   30 * time.Millisecond,
		SendPickTimeout: 100 * time.Millisecond,
		SendFlight:      20 * time.Millisecond,
		NextPrep:        15 * time.Millisecond,
		BotReadyDelay:   10 * time.Millisecond,
	}
}

func TestConfig3x16WingLayoutMirrorAndFullSlotFallback(t *testing.T) {
	if TotalSlotsPerSide != 48 || len(Default25Slots) != 25 || len(Default12Slots) != 12 {
		t.Fatalf("unexpected slot constants: %d, %d, %d", TotalSlotsPerSide, len(Default25Slots), len(Default12Slots))
	}
	if MirrorSlot(0) != 15 || MirrorSlot(16) != 31 || MirrorSlot(43) != 36 {
		t.Fatalf("mirror slot mismatch")
	}
	allUsed := make(map[int]bool, TotalSlotsPerSide)
	for i := 0; i < TotalSlotsPerSide; i++ {
		allUsed[i] = true
	}
	if got := FindFreeSlot(allUsed); got != -1 {
		t.Fatalf("expected -1 when all 48 slots occupied, got %d", got)
	}
}

func TestSessionNoSpoilerArrangeConcurrentRaceAndOverflowSend(t *testing.T) {
	bc := newRecordingBroadcaster()
	room := &model.Room{ID: 8, HostID: 1, Mode: "duel", DuelTotalCards: 50}
	s := NewSession(SessionConfig{
		Room: room, Cards: makeCards(70),
		Player1ID: 1, Player1Name: "alice",
		Player2ID: 2, Player2Name: "bob",
		Timings: fastTimings(), Broadcaster: bc,
	})

	done := make(chan struct{})
	go func() { defer close(done); s.Run() }()

	// 1. 自由布阵支持 25 <-> 12 切换、移动换位与准备取消
	s.HandleSetDeckSize(1, 12)
	s.HandleToggleReady(1, true)
	s.HandleToggleReady(1, false)

	s.mu.Lock()
	if len(s.p1Cards) != 12 || len(s.p2Cards) != 12 || s.p1Ready {
		s.mu.Unlock()
		t.Fatalf("expected 12v12 and unready toggle working")
	}
	card0 := s.p1Cards[0]
	slot0 := s.p1Slots[card0]
	s.mu.Unlock()

	s.HandleArrangeMove(1, slot0, 7)
	s.mu.Lock()
	if s.p1Slots[card0] != 7 {
		s.mu.Unlock()
		t.Fatalf("expected slot moved to 7, got %d", s.p1Slots[card0])
	}
	s.mu.Unlock()

	// 2. 双方就绪触发倒计时 & 无剧透 TrackStartEvent
	s.HandleToggleReady(1, true)
	s.HandleToggleReady(2, true)
	tsEv := bc.waitTrackStart(t, 2*time.Second)
	rawTS, _ := json.Marshal(tsEv)
	rawStr := string(rawTS)
	for _, forbidden := range []string{"title", "source_work", "reveal_hint", "target_card_id"} {
		if strings.Contains(rawStr, forbidden) {
			t.Fatalf("TrackStartEvent leaked spoiler field %q: %s", forbidden, rawStr)
		}
	}

	// 3. 并发模拟高频轨迹转发与双方同时碰牌（用于 -race 竞态压测）
	s.mu.Lock()
	targetID := s.currentTrack.CardID
	s.mu.Unlock()

	var wg sync.WaitGroup
	wg.Add(4)
	go func() {
		defer wg.Done()
		for i := 0; i < 20; i++ {
			s.ForwardPointerHover(1, PointerHoverPayload{X: float64(i), Z: 6, Active: true})
			s.ForwardSwipeTrail(1, SwipeTrailPayload{CommittedZone: "self", Points: []TrailPoint{{X: 1, Z: 6, TMs: int64(i)}}, SpeedCmS: 120})
		}
	}()
	go func() {
		defer wg.Done()
		s.HandleSwipeContact(1, SwipeContactPayload{CardID: targetID, TouchZone: "self", DirX: 0, DirZ: -1, ClientElapsedMs: 25})
	}()
	go func() {
		defer wg.Done()
		s.HandleSwipeContact(2, SwipeContactPayload{CardID: targetID, TouchZone: "enemy", DirX: 0.4, DirZ: 0.8, ClientElapsedMs: 32})
	}()
	go func() {
		defer wg.Done()
		s.SendStateToClient(1)
	}()
	wg.Wait()

	// 4. 测试极端 48 格全满送牌销毁兜底（-1）
	s.mu.Lock()
	for len(s.p2Slots) < TotalSlotsPerSide {
		fakeID := int64(1000 + len(s.p2Slots))
		sl := FindFreeSlot(BuildUsedSlotSet(s.p2Slots))
		if sl < 0 {
			break
		}
		s.p2Slots[fakeID] = sl
		s.p2Cards = append(s.p2Cards, fakeID)
	}
	giveCard := s.p1Cards[0]
	beforeP1 := len(s.p1Cards)
	beforeP2 := len(s.p2Cards)
	s.mu.Unlock()

	flight := s.applySendLocked(1, 2, giveCard, 0)
	if !flight.DiscardedOverflow || flight.ToSlot != -1 || flight.P1Count != beforeP1-1 || flight.P2Count != beforeP2 {
		t.Fatalf("expected overflow discard (-1, receiver unchanged), got %+v", flight)
	}

	s.Stop()
	select {
	case <-done:
	case <-time.After(time.Second):
		t.Fatal("session Run did not terminate after Stop()")
	}
}

func TestInputTypeTelemetryForwarding(t *testing.T) {
	bc := newRecordingBroadcaster()
	room := &model.Room{ID: 12, HostID: 1, Mode: "duel", DuelTotalCards: 50}
	s := NewSession(SessionConfig{
		Room: room, Cards: makeCards(60),
		Player1ID: 1, Player1Name: "alice",
		Player2ID: 2, Player2Name: "bob",
		Timings: fastTimings(), Broadcaster: bc,
	})

	s.ForwardPointerHover(1, PointerHoverPayload{X: 0, Z: 27.5, Active: false, InputType: "pen"})
	s.ForwardSwipeTrail(2, SwipeTrailPayload{
		CommittedZone: "self",
		Points:        []TrailPoint{{X: -5, Z: 10, TMs: 120}},
		SpeedCmS:      140,
		IsEnd:         true,
		InputType:     "touch",
	})
	s.ForwardPointerHover(1, PointerHoverPayload{X: 1, Z: 2, Active: true, InputType: "bogus"})

	bc.mu.Lock()
	defer bc.mu.Unlock()
	if len(bc.events) != 3 {
		t.Fatalf("expected 3 forwarded events, got %d", len(bc.events))
	}
	h1, ok := bc.events[0].(OpponentHoverEvent)
	if !ok || h1.InputType != "touch" {
		t.Fatalf("expected pen normalized to touch hover, got %+v", bc.events[0])
	}
	sw, ok := bc.events[1].(OpponentSwipeEvent)
	if !ok || sw.InputType != "touch" {
		t.Fatalf("expected touch swipe input_type preserved, got %+v", bc.events[1])
	}
	h2, ok := bc.events[2].(OpponentHoverEvent)
	if !ok || h2.InputType != "" {
		t.Fatalf("expected unknown input_type sanitized to empty, got %+v", bc.events[2])
	}
}

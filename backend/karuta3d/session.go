package karuta3d

import (
	"math/rand"
	"sync"
	"time"

	"karuta/backend/mask"
	"karuta/backend/model"
)

type actorStats struct {
	hits, fouls int
	fastestMs   int64
}

// Session 驱动《经典 1v1 动漫歌留多 v2》完整状态机、观察窗仲裁与五拍节奏。
type Session struct {
	room          *model.Room
	broadcaster   Broadcaster
	player1ID     int64
	player1Name   string
	player2ID     int64
	player2Name   string
	botUserID     int64
	botDifficulty string
	timings       TimingConfig

	mu            sync.Mutex
	validCards    []*model.Card
	cardMap       map[int64]*model.Card
	masks           map[int64]*mask.CardMask
	deckSize        int
	cardDisplayMode string
	p1Cards         []int64
	p2Cards       []int64
	p1Slots       map[int64]int
	p2Slots       map[int64]int
	p1Ready       bool
	p2Ready       bool
	queue         []*AudioItem
	queuePos      int
	karafudaIDs   map[int64]bool
	phase         Phase
	countdownSec  int
	trackNum      int
	currentTrack  *AudioItem
	trackStart    time.Time
	trackEnd      time.Time
	p1Lock        ActorLock
	p2Lock        ActorLock
	p1LastDir     Vec2XZ
	p2LastDir     Vec2XZ
	obsActive     bool
	obsDeadline   time.Time
	p1Stats       actorStats
	p2Stats       actorStats
	p1Grabbed     []int64
	p2Grabbed     []int64
	firstBlood    map[int64]bool
	missedTracks  []MissedTrack
	sendFromID    int64
	sendToID      int64
	sendRemaining int
	sendReason    string
	adjustPending map[int64]bool
	adjustEndsAt  time.Time
	paused        bool

	arrangeOnce   sync.Once
	arrangeDoneCh chan struct{}
	obsUpdatedCh  chan struct{}
	skipCh        chan struct{}
	giveCh        chan int64
	adjustDoneCh  chan struct{}
	pauseCh       chan struct{}
	resumeCh      chan struct{}
	stopOnce      sync.Once
	stopCh        chan struct{}
}

func NewSession(cfg SessionConfig) *Session {
	timings := DefaultTimingConfig(cfg.Room.DuelRoundTime)
	if cfg.Timings != nil {
		timings = *cfg.Timings
	}
	diff := cfg.BotDifficulty
	if diff == "" {
		diff = "normal"
	}
	valid := make([]*model.Card, 0, len(cfg.Cards))
	cMap := make(map[int64]*model.Card, len(cfg.Cards))
	for _, c := range cfg.Cards {
		cMap[c.ID] = c
		if len(c.Audios) > 0 || c.AudioPath != "" {
			valid = append(valid, c)
		}
	}
	var masks map[int64]*mask.CardMask
	if cfg.Room.MaskEnabled && cfg.Room.MaskSeed != 0 {
		ids := make([]int64, len(valid))
		for i, c := range valid {
			ids[i] = c.ID
		}
		masks = mask.GenerateMasks(cfg.Room.MaskSeed, ids, cfg.Room.MaskDifficulty)
	}
	s := &Session{
		room: cfg.Room, broadcaster: cfg.Broadcaster,
		player1ID: cfg.Player1ID, player1Name: cfg.Player1Name,
		player2ID: cfg.Player2ID, player2Name: cfg.Player2Name,
		botUserID: cfg.BotUserID, botDifficulty: diff, timings: timings,
		validCards: valid, cardMap: cMap, masks: masks,
		deckSize:        DefaultDeckSizeFromRoom(cfg.Room.DuelTotalCards),
		cardDisplayMode: NormalizeCardDisplayMode(cfg.Room.DuelCardDisplay),
		phase:           PhaseArranging, firstBlood: make(map[int64]bool),
		adjustPending: make(map[int64]bool),
		arrangeDoneCh: make(chan struct{}), obsUpdatedCh: make(chan struct{}, 1),
		skipCh: make(chan struct{}, 1), giveCh: make(chan int64, 4), adjustDoneCh: make(chan struct{}, 1),
		pauseCh: make(chan struct{}, 1), resumeCh: make(chan struct{}, 1),
		stopCh: make(chan struct{}),
	}
	s.mu.Lock()
	s.dealDeckLocked(s.deckSize)
	s.mu.Unlock()
	return s
}

func (s *Session) currentPresenceLocked() CardPresence {
	if s.currentTrack == nil {
		return PresenceKarafuda
	}
	inP1, inP2 := containsID(s.p1Cards, s.currentTrack.CardID), containsID(s.p2Cards, s.currentTrack.CardID)
	switch {
	case inP1 && inP2:
		return PresenceMirror
	case inP1:
		return PresenceP1Only
	case inP2:
		return PresenceP2Only
	default:
		return PresenceKarafuda
	}
}

func (s *Session) Run() {
	s.mu.Lock()
	snap, upd := s.snapshotLocked(), s.broadcastArrangeUpdateLocked()
	s.mu.Unlock()
	s.broadcaster.Broadcast(StateEvent{Type: "karuta3d_state", Data: snap})
	s.broadcaster.Broadcast(upd)

	select {
	case <-s.arrangeDoneCh:
	case <-s.stopCh:
		return
	}

	s.mu.Lock()
	snap, pre := s.snapshotLocked(), s.preloadsLocked(3)
	s.mu.Unlock()
	s.broadcaster.Broadcast(StateEvent{Type: "karuta3d_state", Data: snap})
	s.broadcaster.Broadcast(PhaseChangeEvent{Type: "karuta3d_phase_change", Phase: PhaseCountdown})

	for sec := s.timings.CountdownSec; sec >= 1; sec-- {
		s.mu.Lock()
		s.countdownSec = sec
		s.mu.Unlock()
		s.broadcaster.Broadcast(CountdownEvent{Type: "karuta3d_countdown", SecondsLeft: sec, PreloadTracks: pre})
		if !s.sleepOrStop(s.timings.CountdownStep) {
			return
		}
	}
	s.runTracksLoop()
}

func (s *Session) runTracksLoop() {
	for {
		if !s.checkPauseAndWin() {
			return
		}
		s.mu.Lock()
		item := s.drawNextItemLocked()
		if item == nil {
			s.mu.Unlock()
			s.finishMatch("queue_empty")
			return
		}
		s.trackNum++
		trackNum := s.trackNum
		beforeP1, beforeP2 := copyIDSet(s.p1Cards), copyIDSet(s.p2Cards)
		now := time.Now()
		s.phase, s.currentTrack = PhaseDuel, item
		s.trackStart, s.trackEnd = now, now.Add(s.timings.TrackTimeout)
		s.p1Lock, s.p2Lock = ActorLock{Status: LockNone}, ActorLock{Status: LockNone}
		s.p1LastDir, s.p2LastDir = Vec2XZ{X: 0, Z: -1}, Vec2XZ{X: 0, Z: 1}
		s.obsActive, s.obsDeadline = false, time.Time{}
		s.mu.Unlock()

		for len(s.obsUpdatedCh) > 0 {
			<-s.obsUpdatedCh
		}
		for len(s.skipCh) > 0 {
			<-s.skipCh
		}
		s.broadcaster.Broadcast(TrackStartEvent{
			Type: "karuta3d_track_start", TrackNum: trackNum, AudioURL: item.AudioURL,
			RoundTime: s.timings.TrackTimeout.Seconds(), ServerNowMs: now.UnixMilli(),
			EndsAtMs: s.trackEnd.UnixMilli(), StartRatio: item.StartRatio,
		})
		botCancel := make(chan struct{})
		if s.botUserID != 0 {
			go s.runBotForTrack(item.CardID, botCancel)
		}
		ok := s.waitTrackEnd()
		close(botCancel)
		if !ok {
			return
		}

		res, ev := s.settleTrackLocked()
		s.broadcaster.Broadcast(PhaseChangeEvent{Type: "karuta3d_phase_change", Phase: PhaseVerdictReveal, TrackNum: trackNum})
		s.broadcaster.Broadcast(ev)
		if !s.sleepOrStop(s.timings.VerdictReveal) {
			return
		}
		if won, reason := s.checkWinCondition(); won {
			s.finishMatch(reason)
			return
		}
		if res.SendCount > 0 {
			if !s.runSendSequence(res, trackNum) {
				return
			}
			if won, reason := s.checkWinCondition(); won {
				s.finishMatch(reason)
				return
			}
		}
		if changedIDs := s.changedPlayerIDsLocked(beforeP1, beforeP2); len(changedIDs) > 0 {
			if !s.runPostAdjust(changedIDs, trackNum) {
				return
			}
		}
		s.mu.Lock()
		s.phase, s.currentTrack = PhaseNextPrep, nil
		s.mu.Unlock()
		s.broadcaster.Broadcast(PhaseChangeEvent{Type: "karuta3d_phase_change", Phase: PhaseNextPrep, TrackNum: trackNum})
		if !s.sleepOrStop(s.timings.NextPrep) {
			return
		}
	}
}

func (s *Session) waitTrackEnd() bool {
	trackTimer := time.NewTimer(s.timings.TrackTimeout)
	defer trackTimer.Stop()
	var obsTimer *time.Timer
	var obsCh <-chan time.Time
	defer func() {
		if obsTimer != nil {
			obsTimer.Stop()
		}
	}()
	for {
		select {
		case <-s.stopCh:
			return false
		case <-s.skipCh:
			return true
		case <-trackTimer.C:
			return true
		case <-obsCh:
			return true
		case <-s.obsUpdatedCh:
			s.mu.Lock()
			active, dl := s.obsActive, s.obsDeadline
			s.mu.Unlock()
			if !active {
				continue
			}
			wait := time.Until(dl)
			if wait <= 0 {
				return true
			}
			if obsTimer == nil {
				obsTimer = time.NewTimer(wait)
				obsCh = obsTimer.C
			} else {
				if !obsTimer.Stop() {
					select {
					case <-obsTimer.C:
					default:
					}
				}
				obsTimer.Reset(wait)
			}
		}
	}
}

func (s *Session) runSendSequence(res JudgeResult, trackNum int) bool {
	fromID, toID := s.actorToUserID(res.SendFrom), s.actorToUserID(res.SendTo)
	for rem := res.SendCount; rem > 0; rem-- {
		for len(s.giveCh) > 0 {
			<-s.giveCh
		}
		s.mu.Lock()
		senderCards := append([]int64(nil), s.p1Cards...)
		recSlots := s.p2Slots
		if fromID == s.player2ID {
			senderCards = append([]int64(nil), s.p2Cards...)
			recSlots = s.p1Slots
		}
		if len(senderCards) == 0 {
			s.sendFromID, s.sendToID, s.sendRemaining = 0, 0, 0
			s.mu.Unlock()
			return true
		}
		recFull := FindFreeSlot(BuildUsedSlotSet(recSlots)) == -1
		s.phase, s.sendFromID, s.sendToID, s.sendRemaining, s.sendReason = PhaseSendPick, fromID, toID, rem, res.SendReason
		s.mu.Unlock()

		s.broadcaster.Broadcast(PhaseChangeEvent{Type: "karuta3d_phase_change", Phase: PhaseSendPick, TrackNum: trackNum})
		s.broadcaster.Broadcast(SendPromptEvent{
			Type: "karuta3d_send_prompt", FromUserID: fromID, ToUserID: toID,
			RemainingCount: rem, Reason: res.SendReason, TimeoutMs: s.timings.SendPickTimeout.Milliseconds(),
			SelectableCardIDs: senderCards, ReceiverFull: recFull,
		})

		picked, ok := s.waitPickCard(fromID, senderCards)
		if !ok {
			return false
		}
		flightEv := s.applySendLocked(fromID, toID, picked, rem-1)
		s.broadcaster.Broadcast(PhaseChangeEvent{Type: "karuta3d_phase_change", Phase: PhaseSendFlight, TrackNum: trackNum})
		s.broadcaster.Broadcast(flightEv)
		if !s.sleepOrStop(s.timings.SendFlight) {
			return false
		}
	}
	s.mu.Lock()
	s.sendFromID, s.sendToID, s.sendRemaining, s.sendReason = 0, 0, 0, ""
	s.mu.Unlock()
	return true
}

func (s *Session) waitPickCard(fromID int64, validIDs []int64) (int64, bool) {
	if s.botUserID != 0 && fromID == s.botUserID {
		delay := minDuration(750*time.Millisecond, s.timings.SendPickTimeout/2)
		if !s.sleepOrStop(delay) {
			return 0, false
		}
		return validIDs[rand.Intn(len(validIDs))], true
	}
	t := time.NewTimer(s.timings.SendPickTimeout)
	defer t.Stop()
	for {
		select {
		case <-s.stopCh:
			return 0, false
		case <-t.C:
			return validIDs[0], true
		case cid := <-s.giveCh:
			if containsID(validIDs, cid) {
				return cid, true
			}
		}
	}
}

func (s *Session) sleepOrStop(d time.Duration) bool {
	if d <= 0 {
		return true
	}
	t := time.NewTimer(d)
	defer t.Stop()
	select {
	case <-t.C:
		return true
	case <-s.stopCh:
		return false
	}
}

func minDuration(a, b time.Duration) time.Duration {
	if a < b {
		return a
	}
	return b
}

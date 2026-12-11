package ws

import (
	"time"

	"karuta/backend/achievement"
	"karuta/backend/karuta3d"
	"karuta/backend/model"
	"karuta/backend/store"
)

// DuelSession 是 ws 包与独立 karuta3d 引擎包之间的薄适配器，负责 hub 广播与 DB 结算落库。
type DuelSession struct {
	hub            *RoomHub
	room           *model.Room
	store          *store.Store
	engine         *karuta3d.Session
	player1ID      int64
	player2ID      int64
	botUserID      int64
	roundTimeoutCh chan struct{}
}

type hubBroadcaster struct {
	ds *DuelSession
}

func (b *hubBroadcaster) Broadcast(v any) {
	b.ds.hub.BroadcastJSON(v)
}

func (b *hubBroadcaster) SendToUser(userID int64, v any) {
	b.ds.hub.SendJSONToUser(userID, v)
}

func (b *hubBroadcaster) OnMatchEnded(winnerID int64, p1Grabbed, p2Grabbed []int64, firstBlood map[int64]bool) {
	ds := b.ds
	_ = ds.store.Rooms.UpdateStatus(ds.room.ID, "end")

	if ds.botUserID == 0 {
		if winnerID != 0 {
			_ = ds.store.Rooms.UpdateScore(ds.room.ID, winnerID, 1)
			grabbed := p1Grabbed
			if winnerID == ds.player2ID {
				grabbed = p2Grabbed
			}
			if len(grabbed) > 0 {
				w := winnerID
				_ = ds.store.GameRecords.InsertRecordFull(ds.room.ID, grabbed[len(grabbed)-1], &w, time.Now(), true)
			}
		}

		var snap achievement.DuelSnapshot
		if winnerID != 0 {
			snap.LoserID = ds.player1ID
			snap.LoserGrabbed = len(p1Grabbed)
			if winnerID == ds.player1ID {
				snap.LoserID = ds.player2ID
				snap.LoserGrabbed = len(p2Grabbed)
			}
		}
		snap.WinnerID = winnerID
		snap.FirstBlood = firstBlood
		snap.PlayerIDs = []int64{ds.player1ID, ds.player2ID}
		for uid, unlocks := range achievement.NewEvaluator(ds.store).OnDuelEnd(snap) {
			ds.hub.SendJSONToUser(uid, map[string]any{
				"type":         "achievement_unlocked",
				"achievements": unlocks,
			})
		}
	}

	go func() {
		time.Sleep(3 * time.Second)
		ds.hub.Stop()
	}()
}

func newDuelSessionWithBot(
	hub *RoomHub,
	room *model.Room,
	cards []*model.Card,
	s *store.Store,
	player1, player2, botUserID int64,
	botDifficulty string,
) *DuelSession {
	for _, card := range cards {
		card.Audios = s.CardAudios.GetAudiosForCard(card)
		card.AudioCount = len(card.Audios)
		if card.AudioCount == 0 && card.AudioPath != "" {
			card.AudioCount = 1
		}
	}

	p1Name, p2Name := "", ""
	if u, err := s.Users.GetByID(player1); err == nil {
		p1Name = u.Username
	}
	if u, err := s.Users.GetByID(player2); err == nil {
		p2Name = u.Username
	}

	ds := &DuelSession{
		hub:            hub,
		room:           room,
		store:          s,
		player1ID:      player1,
		player2ID:      player2,
		botUserID:      botUserID,
		roundTimeoutCh: make(chan struct{}, 1),
	}
	ds.engine = karuta3d.NewSession(karuta3d.SessionConfig{
		Room:          room,
		Cards:         cards,
		Player1ID:     player1,
		Player1Name:   p1Name,
		Player2ID:     player2,
		Player2Name:   p2Name,
		BotUserID:     botUserID,
		BotDifficulty: botDifficulty,
		Broadcaster:   &hubBroadcaster{ds: ds},
	})
	return ds
}

func (ds *DuelSession) Run() {
	if ds.engine != nil {
		ds.engine.Run()
	}
}

func (ds *DuelSession) Stop() {
	if ds.engine != nil {
		ds.engine.Stop()
	}
}

func (ds *DuelSession) Pause() {
	if ds.engine != nil {
		ds.engine.Pause()
	}
}

func (ds *DuelSession) Resume() {
	if ds.engine != nil {
		ds.engine.Resume()
	}
}

func (ds *DuelSession) SkipCard() {
	if ds.engine != nil {
		ds.engine.SkipCard()
	}
}

func (ds *DuelSession) SendDuelStateToClient(client *Client) {
	if ds.engine != nil && client != nil {
		ds.engine.SendStateToClient(client.userID)
	}
}

func (ds *DuelSession) HandleArrangeMove(userID int64, fromSlot, toSlot int) {
	if ds.engine != nil {
		ds.engine.HandleArrangeMove(userID, fromSlot, toSlot)
	}
}

func (ds *DuelSession) HandleSetDeckSize(userID int64, deckSize int) {
	if ds.engine != nil {
		ds.engine.HandleSetDeckSize(userID, deckSize)
	}
}

func (ds *DuelSession) HandleSetCardDisplay(userID int64, mode string) {
	if ds.engine != nil {
		ds.engine.HandleSetCardDisplay(userID, mode)
	}
	if ds.store != nil && ds.room != nil {
		_ = ds.store.Rooms.UpdateDuelCardDisplay(ds.room.ID, karuta3d.NormalizeCardDisplayMode(mode))
	}
}

func (ds *DuelSession) HandleConfirmAdjust(userID int64) {
	if ds.engine != nil {
		ds.engine.HandleConfirmAdjust(userID)
	}
}

func (ds *DuelSession) HandleToggleReady(userID int64, ready bool) {
	if ds.engine != nil {
		ds.engine.HandleToggleReady(userID, ready)
	}
}

func (ds *DuelSession) HandleSwipeContact(userID int64, p karuta3d.SwipeContactPayload) {
	if ds.engine != nil {
		ds.engine.HandleSwipeContact(userID, p)
	}
}

func (ds *DuelSession) HandleGiveCard(userID, cardID int64) {
	if ds.engine != nil {
		ds.engine.HandleGiveCard(userID, cardID)
	}
}

func (ds *DuelSession) ForwardPointerHover(userID int64, p karuta3d.PointerHoverPayload) {
	if ds.engine != nil {
		ds.engine.ForwardPointerHover(userID, p)
	}
}

func (ds *DuelSession) ForwardSwipeTrail(userID int64, p karuta3d.SwipeTrailPayload) {
	if ds.engine != nil {
		ds.engine.ForwardSwipeTrail(userID, p)
	}
}

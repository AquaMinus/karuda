package ws

import (
	"encoding/json"
	"sync"
	"time"

	"karuta/backend/karuta3d"
	"karuta/backend/model"
	"karuta/backend/store"
)

// HubManager manages all active 1v1 room hubs.
type HubManager struct {
	mu   sync.RWMutex
	hubs map[int64]*RoomHub
}

func NewHubManager() *HubManager {
	return &HubManager{
		hubs: make(map[int64]*RoomHub),
	}
}

// GetOrCreate returns an existing hub or creates and starts a new one.
func (m *HubManager) GetOrCreate(roomID int64) *RoomHub {
	m.mu.Lock()
	defer m.mu.Unlock()

	if h, ok := m.hubs[roomID]; ok {
		return h
	}
	h := newRoomHub(roomID, m)
	m.hubs[roomID] = h
	go h.Run()
	return h
}

// DisconnectUserEverywhere disconnects a disabled user across all active hubs.
func (m *HubManager) DisconnectUserEverywhere(userID int64) {
	m.mu.RLock()
	hubs := make([]*RoomHub, 0, len(m.hubs))
	for _, h := range m.hubs {
		hubs = append(hubs, h)
	}
	m.mu.RUnlock()
	for _, h := range hubs {
		h.DisconnectUser(userID)
	}
}

// Get returns an existing hub or nil.
func (m *HubManager) Get(roomID int64) *RoomHub {
	m.mu.RLock()
	defer m.mu.RUnlock()
	return m.hubs[roomID]
}

// Remove deletes a hub from the manager.
func (m *HubManager) Remove(roomID int64) {
	m.mu.Lock()
	defer m.mu.Unlock()
	delete(m.hubs, roomID)
}

// Stats returns active hubs and total WebSocket connections.
func (m *HubManager) Stats() (hubs int, connections int) {
	m.mu.RLock()
	defer m.mu.RUnlock()
	hubs = len(m.hubs)
	for _, h := range m.hubs {
		connections += h.ConnectionCount()
	}
	return hubs, connections
}

// StopAll closes every active room hub gracefully.
func (m *HubManager) StopAll() {
	m.mu.RLock()
	hubs := make([]*RoomHub, 0, len(m.hubs))
	for _, hub := range m.hubs {
		hubs = append(hubs, hub)
	}
	m.mu.RUnlock()
	for _, hub := range hubs {
		hub.Stop()
	}
}

// RoomHub is the WebSocket hub for a single 1v1 duel room.
type RoomHub struct {
	RoomID        int64
	manager       *HubManager
	clients       map[*Client]bool
	broadcast     chan []byte
	register      chan *Client
	unregister    chan *Client
	duelSession   *DuelSession
	botUserID     int64
	botDifficulty string
	stopCh        chan struct{}
	mu            sync.RWMutex
}

// ConnectionCount returns currently registered WS clients.
func (h *RoomHub) ConnectionCount() int {
	h.mu.RLock()
	defer h.mu.RUnlock()
	return len(h.clients)
}

func newRoomHub(roomID int64, manager *HubManager) *RoomHub {
	return &RoomHub{
		RoomID:        roomID,
		manager:       manager,
		clients:       make(map[*Client]bool),
		broadcast:     make(chan []byte, 256),
		register:      make(chan *Client, 16),
		unregister:    make(chan *Client, 16),
		stopCh:        make(chan struct{}),
		botDifficulty: "normal",
	}
}

// SetBotConfig saves the AI opponent configuration before match start.
func (h *RoomHub) SetBotConfig(botUserID int64, difficulty string) {
	h.mu.Lock()
	defer h.mu.Unlock()
	h.botUserID = botUserID
	if difficulty != "" {
		h.botDifficulty = difficulty
	}
}

// BotConfig returns configured AI opponent user ID and difficulty.
func (h *RoomHub) BotConfig() (int64, string) {
	h.mu.RLock()
	defer h.mu.RUnlock()
	return h.botUserID, h.botDifficulty
}

// Stop terminates the hub goroutine and removes it from the manager.
func (h *RoomHub) Stop() {
	select {
	case <-h.stopCh:
	default:
		close(h.stopCh)
	}
}

// Run is the main event loop for the hub.
func (h *RoomHub) Run() {
	for {
		select {
		case <-h.stopCh:
			h.mu.RLock()
			ds := h.duelSession
			h.mu.RUnlock()
			if ds != nil {
				ds.Stop()
				if room, err := ds.store.Rooms.GetByID(ds.room.ID); err == nil && (room.Status == "reading" || room.Status == "paused") {
					_ = ds.store.Rooms.UpdateStatus(ds.room.ID, "end")
				}
			}
			h.mu.Lock()
			for client := range h.clients {
				close(client.send)
			}
			h.clients = make(map[*Client]bool)
			h.mu.Unlock()
			if h.manager != nil {
				h.manager.Remove(h.RoomID)
			}
			return

		case client := <-h.register:
			h.mu.Lock()
			h.clients[client] = true
			ds := h.duelSession
			h.mu.Unlock()
			if data, err := json.Marshal(map[string]interface{}{
				"type":       "player_joined",
				"user_id":    client.userID,
				"username":   client.username,
				"avatar_url": client.avatarURL,
				"role":       client.role,
			}); err == nil {
				h.broadcast <- data
			}
			if ds != nil {
				go ds.SendDuelStateToClient(client)
			}

		case client := <-h.unregister:
			h.mu.Lock()
			if _, ok := h.clients[client]; ok {
				delete(h.clients, client)
				close(client.send)
			}
			remaining := len(h.clients)
			h.mu.Unlock()
			if data, err := json.Marshal(map[string]interface{}{
				"type":    "player_offline",
				"user_id": client.userID,
			}); err == nil {
				select {
				case h.broadcast <- data:
				default:
				}
			}

			if remaining == 0 {
				go func() {
					h.mu.RLock()
					hasSess := h.duelSession != nil
					h.mu.RUnlock()
					timeout := 30 * time.Second
					if !hasSess {
						timeout = 10 * time.Minute
					}
					time.Sleep(timeout)
					h.mu.RLock()
					stillEmpty := len(h.clients) == 0
					h.mu.RUnlock()
					if stillEmpty {
						h.Stop()
					}
				}()
			}

		case msg := <-h.broadcast:
			h.mu.RLock()
			for client := range h.clients {
				safeSend(client, msg)
			}
			h.mu.RUnlock()
		}
	}
}

// Broadcast sends a message to all connected clients.
func (h *RoomHub) Broadcast(msg []byte) {
	select {
	case h.broadcast <- msg:
	default:
	}
}

// BroadcastJSON marshals v and broadcasts it.
func (h *RoomHub) BroadcastJSON(v interface{}) {
	data, err := json.Marshal(v)
	if err != nil {
		return
	}
	h.Broadcast(data)
}

// SendToUser sends a message to a specific user.
func (h *RoomHub) SendToUser(userID int64, msg []byte) {
	h.mu.RLock()
	defer h.mu.RUnlock()
	for client := range h.clients {
		if client.userID == userID {
			safeSend(client, msg)
		}
	}
}

// SendJSONToUser marshals v and sends it to the specified user.
func (h *RoomHub) SendJSONToUser(userID int64, v interface{}) {
	data, err := json.Marshal(v)
	if err != nil {
		return
	}
	h.SendToUser(userID, data)
}

// DisconnectUser forcibly disconnects a user from the hub.
func (h *RoomHub) DisconnectUser(userID int64) {
	h.mu.RLock()
	var target *Client
	for c := range h.clients {
		if c.userID == userID {
			target = c
			break
		}
	}
	h.mu.RUnlock()
	if target != nil {
		select {
		case h.unregister <- target:
		default:
		}
	}
}

// OnlineUserIDs returns the list of currently connected user IDs.
func (h *RoomHub) OnlineUserIDs() []int64 {
	h.mu.RLock()
	defer h.mu.RUnlock()
	ids := make([]int64, 0, len(h.clients))
	for c := range h.clients {
		ids = append(ids, c.userID)
	}
	return ids
}

// StartDuelGame initializes a 1v1 duel session.
func (h *RoomHub) StartDuelGame(room *model.Room, cards []*model.Card, s *store.Store, player1, player2 int64) {
	h.StartDuelGameWithBot(room, cards, s, player1, player2, 0, "")
}

// StartDuelGameWithBot initializes a 1v1 duel session with optional AI Bot seat.
func (h *RoomHub) StartDuelGameWithBot(room *model.Room, cards []*model.Card, s *store.Store, player1, player2, botUserID int64, botDifficulty string) {
	h.mu.Lock()
	defer h.mu.Unlock()
	if h.duelSession != nil {
		return
	}
	ds := newDuelSessionWithBot(h, room, cards, s, player1, player2, botUserID, botDifficulty)
	h.duelSession = ds
	go ds.Run()
}

// HandleKaruta3DSwipeContact routes a swipe contact event to the karuta3d session.
func (h *RoomHub) HandleKaruta3DSwipeContact(userID int64, p karuta3d.SwipeContactPayload) {
	h.mu.RLock()
	ds := h.duelSession
	h.mu.RUnlock()
	if ds != nil {
		ds.HandleSwipeContact(userID, p)
	}
}

// ForwardKaruta3DHover forwards throttled pointer hover coordinates without holding referee locks.
func (h *RoomHub) ForwardKaruta3DHover(userID int64, p karuta3d.PointerHoverPayload) {
	h.mu.RLock()
	ds := h.duelSession
	h.mu.RUnlock()
	if ds != nil {
		ds.ForwardPointerHover(userID, p)
	}
}

// ForwardKaruta3DSwipeTrail forwards segmented swipe blade points without holding referee locks.
func (h *RoomHub) ForwardKaruta3DSwipeTrail(userID int64, p karuta3d.SwipeTrailPayload) {
	h.mu.RLock()
	ds := h.duelSession
	h.mu.RUnlock()
	if ds != nil {
		ds.ForwardSwipeTrail(userID, p)
	}
}

// HandleDuelArrangeMove routes a 3x16 slot move/swap to the duel session.
func (h *RoomHub) HandleDuelArrangeMove(userID int64, fromSlot, toSlot int) {
	h.mu.RLock()
	ds := h.duelSession
	h.mu.RUnlock()
	if ds != nil {
		ds.HandleArrangeMove(userID, fromSlot, toSlot)
	}
}

// HandleDuelSetDeckSize switches 25 vs 12 cards per side during arrangement.
func (h *RoomHub) HandleDuelSetDeckSize(userID int64, deckSize int) {
	h.mu.RLock()
	ds := h.duelSession
	h.mu.RUnlock()
	if ds != nil {
		ds.HandleSetDeckSize(userID, deckSize)
	}
}

// HandleDuelSetCardDisplay switches image_only vs image_text card display during arrangement.
func (h *RoomHub) HandleDuelSetCardDisplay(userID int64, mode string) {
	h.mu.RLock()
	ds := h.duelSession
	h.mu.RUnlock()
	if ds != nil {
		ds.HandleSetCardDisplay(userID, mode)
	}
}

// HandleDuelConfirmAdjust confirms post-round board adjustment for a player.
func (h *RoomHub) HandleDuelConfirmAdjust(userID int64) {
	h.mu.RLock()
	ds := h.duelSession
	h.mu.RUnlock()
	if ds != nil {
		ds.HandleConfirmAdjust(userID)
	}
}

// HandleDuelToggleReady toggles ready lock state during arrangement.
func (h *RoomHub) HandleDuelToggleReady(userID int64, ready bool) {
	h.mu.RLock()
	ds := h.duelSession
	h.mu.RUnlock()
	if ds != nil {
		ds.HandleToggleReady(userID, ready)
	}
}

// HandleDuelGiveCard routes a give_card to the duel session.
func (h *RoomHub) HandleDuelGiveCard(userID, cardID int64) {
	h.mu.RLock()
	ds := h.duelSession
	h.mu.RUnlock()
	if ds != nil {
		ds.HandleGiveCard(userID, cardID)
	}
}

// SendDuelStateToClient sends duel state to a reconnecting client.
func (h *RoomHub) SendDuelStateToClient(client *Client) {
	h.mu.RLock()
	ds := h.duelSession
	h.mu.RUnlock()
	if ds != nil {
		ds.SendDuelStateToClient(client)
	}
}

// PauseGame signals the duel session to pause.
func (h *RoomHub) PauseGame() {
	h.mu.RLock()
	ds := h.duelSession
	h.mu.RUnlock()
	if ds != nil {
		ds.Pause()
	}
}

// SkipCard signals the duel session to skip the current card.
func (h *RoomHub) SkipCard() {
	h.mu.RLock()
	ds := h.duelSession
	h.mu.RUnlock()
	if ds != nil {
		ds.SkipCard()
	}
}

// ResumeGame signals the duel session to resume.
func (h *RoomHub) ResumeGame() {
	h.mu.RLock()
	ds := h.duelSession
	h.mu.RUnlock()
	if ds != nil {
		ds.Resume()
	}
}

// GetUsername returns the username for a given userID (from connected clients).
func (h *RoomHub) GetUsername(userID int64) string {
	h.mu.RLock()
	defer h.mu.RUnlock()
	for c := range h.clients {
		if c.userID == userID {
			return c.username
		}
	}
	return ""
}

// OnlinePlayerIDs returns IDs of connected clients that are NOT spectators.
func (h *RoomHub) OnlinePlayerIDs() []int64 {
	h.mu.RLock()
	defer h.mu.RUnlock()
	ids := make([]int64, 0, len(h.clients))
	for c := range h.clients {
		if c.role != "spectator" {
			ids = append(ids, c.userID)
		}
	}
	return ids
}

// UpdateClientRole updates the role of a connected client.
func (h *RoomHub) UpdateClientRole(userID int64, role string) {
	h.mu.Lock()
	defer h.mu.Unlock()
	for c := range h.clients {
		if c.userID == userID {
			c.role = role
		}
	}
}

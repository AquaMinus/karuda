package ws

import (
	"encoding/json"
	"log/slog"
	"net/http"
	"time"

	"karuta/backend/karuta3d"
	"karuta/backend/security"

	"github.com/gorilla/websocket"
)

const (
	writeWait       = 10 * time.Second
	pongWait        = 60 * time.Second
	pingPeriod      = 30 * time.Second
	maxMessageSize  = 16384
	chatMaxRunes    = 100
	chatMinInterval = 300 * time.Millisecond
)

var upgrader = websocket.Upgrader{
	ReadBufferSize:  1024,
	WriteBufferSize: 1024,
	CheckOrigin:     security.OriginAllowed,
}

// Client represents a single WebSocket connection.
type Client struct {
	hub       *RoomHub
	conn      *websocket.Conn
	send      chan []byte
	userID    int64
	username  string
	avatarURL string
	role      string
}

// wsMessage is the generic message envelope for incoming WS messages.
type wsMessage struct {
	Type     string          `json:"type"`
	CardID   int64           `json:"card_id,omitempty"`
	RoundID  int             `json:"round_id,omitempty"`
	CmdID    int64           `json:"cmd_id,omitempty"`
	Text     string          `json:"text,omitempty"`
	TargetID int64           `json:"target_id,omitempty"`
	Data     json.RawMessage `json:"data,omitempty"`
}

// NewClient creates and registers a new client, then starts its pumps.
func NewClient(hub *RoomHub, conn *websocket.Conn, userID int64, username, avatarURL, role string) *Client {
	c := &Client{
		hub:       hub,
		conn:      conn,
		send:      make(chan []byte, 256),
		userID:    userID,
		username:  username,
		avatarURL: avatarURL,
		role:      role,
	}
	hub.register <- c
	go c.writePump()
	go c.readPump()
	return c
}

func (c *Client) readPump() {
	defer func() {
		c.hub.unregister <- c
		c.conn.Close()
	}()

	c.conn.SetReadLimit(maxMessageSize)
	c.conn.SetReadDeadline(time.Now().Add(pongWait))
	c.conn.SetPongHandler(func(string) error {
		c.conn.SetReadDeadline(time.Now().Add(pongWait))
		return nil
	})

	var lastChat time.Time

	for {
		_, raw, err := c.conn.ReadMessage()
		if err != nil {
			if websocket.IsUnexpectedCloseError(err, websocket.CloseGoingAway, websocket.CloseAbnormalClosure) {
				slog.Error("ws read error", "user_id", c.userID, "err", err)
			}
			break
		}

		var msg wsMessage
		if err := json.Unmarshal(raw, &msg); err != nil {
			slog.Warn("ws unmarshal error", "user_id", c.userID, "err", err)
			continue
		}
		payloadRaw := raw
		if len(msg.Data) > 0 {
			payloadRaw = msg.Data
		}

		switch msg.Type {
		case "swipe_contact":
			if c.role != "spectator" {
				var p karuta3d.SwipeContactPayload
				if err := json.Unmarshal(payloadRaw, &p); err == nil {
					if p.CardID == 0 {
						p.CardID = msg.CardID
					}
					c.hub.HandleKaruta3DSwipeContact(c.userID, p)
				}
			}
		case "pointer_hover":
			if c.role != "spectator" {
				var p karuta3d.PointerHoverPayload
				if err := json.Unmarshal(payloadRaw, &p); err == nil {
					c.hub.ForwardKaruta3DHover(c.userID, p)
				}
			}
		case "swipe_trail":
			if c.role != "spectator" {
				var p karuta3d.SwipeTrailPayload
				if err := json.Unmarshal(payloadRaw, &p); err == nil {
					c.hub.ForwardKaruta3DSwipeTrail(c.userID, p)
				}
			}
		case "media_event":
			slog.Info("media event", "user_id", c.userID, "round_id", msg.RoundID, "event", msg.Text)
		case "give_card":
			if c.role != "spectator" {
				cardID := msg.CardID
				if cardID == 0 {
					var gp karuta3d.GiveCardPayload
					if err := json.Unmarshal(payloadRaw, &gp); err == nil {
						cardID = gp.CardID
					}
				}
				c.hub.HandleDuelGiveCard(c.userID, cardID)
			}
		case "arrange_move", "duel_arrange_move":
			if c.role != "spectator" {
				var mv karuta3d.ArrangeMovePayload
				if err := json.Unmarshal(payloadRaw, &mv); err == nil {
					c.hub.HandleDuelArrangeMove(c.userID, mv.FromSlot, mv.ToSlot)
				}
			}
		case "set_deck_size":
			if c.role != "spectator" {
				var dp karuta3d.SetDeckSizePayload
				if err := json.Unmarshal(payloadRaw, &dp); err == nil {
					c.hub.HandleDuelSetDeckSize(c.userID, dp.DeckSize)
				}
			}
		case "set_card_display":
			if c.role != "spectator" {
				var cp karuta3d.SetCardDisplayPayload
				if err := json.Unmarshal(payloadRaw, &cp); err == nil {
					c.hub.HandleDuelSetCardDisplay(c.userID, cp.CardDisplayMode)
				}
			}
		case "confirm_adjust":
			if c.role != "spectator" {
				c.hub.HandleDuelConfirmAdjust(c.userID)
			}
		case "toggle_ready":
			if c.role != "spectator" {
				var rp karuta3d.ToggleReadyPayload
				if err := json.Unmarshal(payloadRaw, &rp); err == nil {
					c.hub.HandleDuelToggleReady(c.userID, rp.Ready)
				}
			}
		case "duel_arrange_ready":
			if c.role != "spectator" {
				c.hub.HandleDuelToggleReady(c.userID, true)
			}
		case "pause":
			c.hub.PauseGame()
		case "resume":
			c.hub.ResumeGame()
		case "chat":
			if time.Since(lastChat) < chatMinInterval {
				continue
			}
			lastChat = time.Now()
			text := []rune(msg.Text)
			if len(text) > chatMaxRunes {
				text = text[:chatMaxRunes]
			}
			if len(text) > 0 {
				c.hub.BroadcastJSON(map[string]interface{}{
					"type":     "chat_message",
					"user_id":  c.userID,
					"username": c.username,
					"role":     c.role,
					"text":     string(text),
				})
			}
		case "egg_throw":
			if time.Since(lastChat) < chatMinInterval {
				continue
			}
			lastChat = time.Now()
			targetName := c.hub.GetUsername(msg.TargetID)
			c.hub.BroadcastJSON(map[string]interface{}{
				"type":        "egg_throw",
				"from_id":     c.userID,
				"from_name":   c.username,
				"target_id":   msg.TargetID,
				"target_name": targetName,
			})
		case "ping":
		default:
			slog.Warn("ws unknown message", "type", msg.Type, "user_id", c.userID)
		}
	}
}

func (c *Client) writePump() {
	ticker := time.NewTicker(pingPeriod)
	defer func() {
		ticker.Stop()
		c.conn.Close()
	}()

	for {
		select {
		case msg, ok := <-c.send:
			c.conn.SetWriteDeadline(time.Now().Add(writeWait))
			if !ok {
				c.conn.WriteMessage(websocket.CloseMessage, []byte{})
				return
			}
			if err := c.conn.WriteMessage(websocket.TextMessage, msg); err != nil {
				slog.Error("ws write error", "user_id", c.userID, "err", err)
				return
			}

		case <-ticker.C:
			c.conn.SetWriteDeadline(time.Now().Add(writeWait))
			if err := c.conn.WriteMessage(websocket.PingMessage, nil); err != nil {
				return
			}
		}
	}
}

// UpgradeHandler upgrades the HTTP connection and creates a new Client.
func UpgradeHandler(hub *RoomHub, w http.ResponseWriter, r *http.Request, userID int64, username, avatarURL, role string) {
	conn, err := upgrader.Upgrade(w, r, nil)
	if err != nil {
		slog.Error("ws upgrade error", "err", err)
		return
	}
	NewClient(hub, conn, userID, username, avatarURL, role)
}

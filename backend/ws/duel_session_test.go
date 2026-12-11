package ws

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"karuta/backend/karuta3d"
	"karuta/backend/model"
	"karuta/backend/store"

	"github.com/gorilla/websocket"
)

func newTestDuelStore(t *testing.T) *store.Store {
	t.Helper()
	db, err := store.OpenDB(filepath.Join(t.TempDir(), "karuta.db"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { db.Close() })
	if _, err := db.Exec(`
		INSERT INTO users (id, username, email, password) VALUES (1, 'p1', 'p1@test', 'x'), (2, 'p2', 'p2@test', 'x');
	`); err != nil {
		t.Fatal(err)
	}
	return store.NewStore(db)
}

func makeTestCards(n int) []*model.Card {
	cards := make([]*model.Card, 0, n)
	for i := 1; i <= n; i++ {
		id := int64(i)
		cards = append(cards, &model.Card{
			ID:          id,
			DisplayText: fmt.Sprintf("Card-%d", i),
			Series:      "Anime",
			AudioPath:   fmt.Sprintf("audio/%d.wav", i),
		})
	}
	return cards
}

func TestKaruta3DWSAdapterIntegration(t *testing.T) {
	s := newTestDuelStore(t)
	hub := newRoomHub(1, nil)
	go hub.Run()
	defer hub.Stop()

	room := &model.Room{ID: 1, HostID: 1, Mode: "duel", DuelTotalCards: 50}
	hub.StartDuelGameWithBot(room, makeTestCards(60), s, 1, 2, 0, "")

	done := make(chan struct{})
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		conn, err := upgrader.Upgrade(w, r, nil)
		if err != nil {
			return
		}
		NewClient(hub, conn, 1, "p1", "", "duel_p1")
		close(done)
	}))
	defer srv.Close()

	wsConn, _, err := websocket.DefaultDialer.Dial("ws"+strings.TrimPrefix(srv.URL, "http"), nil)
	if err != nil {
		t.Fatal(err)
	}
	defer wsConn.Close()
	<-done

	_ = wsConn.SetReadDeadline(time.Now().Add(2 * time.Second))
	var stateMsg struct {
		Type string                `json:"type"`
		Data karuta3d.MatchSnapshot `json:"data"`
	}
	for i := 0; i < 4; i++ {
		_, raw, err := wsConn.ReadMessage()
		if err != nil {
			t.Fatal(err)
		}
		var env struct {
			Type string `json:"type"`
		}
		_ = json.Unmarshal(raw, &env)
		if env.Type == "karuta3d_state" {
			_ = json.Unmarshal(raw, &stateMsg)
			break
		}
	}
	if stateMsg.Type != "karuta3d_state" || stateMsg.Data.Player1.CardCount != 25 || stateMsg.Data.GridCols != 16 {
		t.Fatalf("unexpected adapter karuta3d_state: %+v", stateMsg)
	}

	// 验证薄适配器能正确路由 hover/trail 与 toggle_ready（全部 snake_case）
	if err := wsConn.WriteJSON(map[string]any{"type": "pointer_hover", "x": 12.5, "z": 8.0, "active": true}); err != nil {
		t.Fatal(err)
	}
	if err := wsConn.WriteJSON(map[string]any{"type": "toggle_ready", "ready": true}); err != nil {
		t.Fatal(err)
	}

	gotHover := false
	gotReady := false
	for i := 0; i < 6 && (!gotHover || !gotReady); i++ {
		_, raw, err := wsConn.ReadMessage()
		if err != nil {
			t.Fatal(err)
		}
		var env struct {
			Type    string `json:"type"`
			P1Ready bool   `json:"p1_ready"`
		}
		_ = json.Unmarshal(raw, &env)
		if env.Type == "karuta3d_opponent_hover" {
			gotHover = true
		} else if env.Type == "karuta3d_arrange_update" && env.P1Ready {
			gotReady = true
		}
	}
	if !gotHover || !gotReady {
		t.Fatalf("expected hover (%v) and arrange update (%v) over WS adapter", gotHover, gotReady)
	}
}

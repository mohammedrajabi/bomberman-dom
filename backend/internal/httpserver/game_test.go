package httpserver

import (
	"encoding/json"
	"fmt"
	"math"
	"reflect"
	"testing"
	"time"

	"bomberman-dom/backend/internal/game"
	"bomberman-dom/backend/internal/ws"
	"github.com/gorilla/websocket"
)

func awaitGameStart(t *testing.T, conn *websocket.Conn) game.Started {
	t.Helper()
	_ = conn.SetReadDeadline(time.Now().Add(13 * time.Second))
	for {
		var message ws.Message
		if err := conn.ReadJSON(&message); err != nil {
			t.Fatal(err)
		}
		if message.Type == "game.started" {
			var result game.Started
			if err := json.Unmarshal(message.Payload, &result); err != nil {
				t.Fatal(err)
			}
			return result
		}
	}
}

func TestFourPlayerGameOverWebSocket(t *testing.T) {
	server, _ := foundation(t)
	clients := make([]*websocket.Conn, 4)
	skins := []string{"red", "blue", "green", "yellow"}
	var credentials map[string]string
	for i := range clients {
		clients[i] = dial(t, server)
		sendEvent(t, clients[i], "session.join", map[string]string{"nickname": fmt.Sprintf("Player%d", i), "skinId": skins[i]})
		accepted := readEvent(t, clients[i], "session.accepted")
		if i == 0 {
			_ = json.Unmarshal(accepted, &credentials)
		}
	}
	initial := awaitGameStart(t, clients[0])
	if len(initial.Players) != 4 || len(initial.Arena.Tiles) != 195 {
		t.Fatal("incomplete game state")
	}
	for _, conn := range clients[1:] {
		other := awaitGameStart(t, conn)
		if !reflect.DeepEqual(initial, other) {
			t.Fatal("different initial maps or positions")
		}
	}
	sendEvent(t, clients[0], "game.input", map[string]any{"sequence": 1, "direction": "right", "moving": true, "x": 999, "playerId": initial.Players[1].ID})
	var snapshot game.Snapshot
	for attempts := 0; attempts < 60; attempts++ {
		_ = json.Unmarshal(readEvent(t, clients[0], "game.snapshot"), &snapshot)
		if snapshot.Players[0].X > 1.5 {
			break
		}
	}
	if snapshot.Players[0].X <= 1.5 || snapshot.Players[0].X > 3.7+1e-6 || snapshot.Players[1].X != initial.Players[1].X {
		t.Fatal("invalid authoritative movement")
	}
	sendEvent(t, clients[0], "game.input", map[string]any{"sequence": 2, "direction": "right", "moving": false})
	for attempts := 0; attempts < 60; attempts++ {
		_ = json.Unmarshal(readEvent(t, clients[0], "game.snapshot"), &snapshot)
		if snapshot.Players[0].Sequence == 2 {
			break
		}
	}
	if snapshot.Players[0].Sequence != 2 || snapshot.Players[0].Moving {
		t.Fatal("release was not acknowledged")
	}
	x := snapshot.Players[0].X
	replacement := dial(t, server)
	sendEvent(t, replacement, "session.resume", map[string]string{"token": credentials["token"]})
	restored := awaitGameStart(t, replacement)
	if !reflect.DeepEqual(restored.Arena, initial.Arena) || math.Abs(restored.Players[0].X-x) > 1e-6 {
		t.Fatal("resume did not restore current arena/position")
	}
	sendEvent(t, replacement, "game.bomb", map[string]any{"matchId": restored.ID, "ownerId": "forged", "x": 999})
	var placed struct {
		Event string    `json:"event"`
		Data  game.Bomb `json:"data"`
	}
	_ = json.Unmarshal(readEvent(t, replacement, "game.event"), &placed)
	if placed.Event != "bomb.placed" || placed.Data.OwnerID != restored.Players[0].ID || placed.Data.X != int(x) {
		t.Fatal("bomb protocol did not use authenticated identity/position")
	}
	var remote struct {
		Event string    `json:"event"`
		Data  game.Bomb `json:"data"`
	}
	_ = json.Unmarshal(readEvent(t, clients[1], "game.event"), &remote)
	if remote.Data.ID != placed.Data.ID || remote.Data.ExplodeAt != placed.Data.ExplodeAt {
		t.Fatal("bomb placement not synchronized")
	}
	sendEvent(t, replacement, "chat.send", map[string]string{"text": "Chat still works in game"})
	if message := string(readEvent(t, clients[1], "chat.message")); message == "" {
		t.Fatal("missing in-game chat")
	}
	sendEvent(t, replacement, "client.ping", map[string]any{})
	if string(readEvent(t, replacement, "server.pong")) != "{}" {
		t.Fatal("M0 ping/pong changed")
	}
}

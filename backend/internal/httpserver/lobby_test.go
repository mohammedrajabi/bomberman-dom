package httpserver

import (
	"encoding/json"
	"strings"
	"testing"
	"time"

	"bomberman-dom/backend/internal/lobby"
	"bomberman-dom/backend/internal/ws"
	"github.com/gorilla/websocket"
)

func sendEvent(t *testing.T, conn *websocket.Conn, event string, value any) {
	t.Helper()
	data, err := json.Marshal(value)
	if err != nil {
		t.Fatal(err)
	}
	if err := conn.WriteJSON(ws.Message{Type: event, Payload: data}); err != nil {
		t.Fatal(err)
	}
}

func readEvent(t *testing.T, conn *websocket.Conn, event string) json.RawMessage {
	t.Helper()
	_ = conn.SetReadDeadline(time.Now().Add(3 * time.Second))
	for {
		var message ws.Message
		if err := conn.ReadJSON(&message); err != nil {
			t.Fatalf("waiting for %s: %v", event, err)
		}
		if message.Type == event {
			return message.Payload
		}
	}
}

func TestLobbyOverWebSocket(t *testing.T) {
	server, _ := foundation(t)
	a := dial(t, server)
	observer := dial(t, server)
	sendEvent(t, observer, "lobby.watch", map[string]any{})
	readEvent(t, observer, "lobby.state")
	sendEvent(t, a, "session.join", map[string]string{"nickname": "Alice", "skinId": "red"})
	var accepted map[string]string
	_ = json.Unmarshal(readEvent(t, a, "session.accepted"), &accepted)
	if len(accepted["token"]) != 64 {
		t.Fatal("private token missing")
	}
	var state lobby.State
	public := readEvent(t, observer, "lobby.state")
	if strings.Contains(string(public), accepted["token"]) || strings.Contains(string(public), "token") {
		t.Fatal("token leaked to observer")
	}
	_ = json.Unmarshal(public, &state)
	if state.PlayerCount != 1 || state.Players[0].Nickname != "Alice" {
		t.Fatalf("observer did not receive registration %+v", state)
	}
	b := dial(t, server)
	sendEvent(t, b, "session.join", map[string]string{"nickname": "Bob", "skinId": "blue"})
	readEvent(t, b, "session.accepted")
	readEvent(t, b, "lobby.state")
	sendEvent(t, b, "lobby.map_select", map[string]string{"mapId": "forest"})
	if !strings.Contains(string(readEvent(t, b, "server.error")), "not_leader") {
		t.Fatal("non-leader changed map")
	}
	sendEvent(t, a, "lobby.map_select", map[string]string{"mapId": "forest"})
	_ = json.Unmarshal(readEvent(t, b, "lobby.state"), &state)
	if state.MapID != "forest" {
		t.Fatal("leader map selection not broadcast")
	}
	sendEvent(t, a, "chat.send", map[string]string{"text": "<img src=x onerror=alert(1)>", "nickname": "Forged"})
	var chat lobby.ChatMessage
	_ = json.Unmarshal(readEvent(t, b, "chat.message"), &chat)
	if chat.Nickname != "Alice" || chat.PlayerID != accepted["playerId"] || chat.Text != "<img src=x onerror=alert(1)>" {
		t.Fatalf("bad identity or text %+v", chat)
	}
	// A replacement socket can resume even before the previous one disconnects.
	replacement := dial(t, server)
	sendEvent(t, replacement, "session.resume", map[string]string{"token": accepted["token"]})
	var resumed map[string]string
	_ = json.Unmarshal(readEvent(t, replacement, "session.accepted"), &resumed)
	if resumed["playerId"] != accepted["playerId"] {
		t.Fatal("identity changed during resume")
	}
	// An auto-retrying tab must be able to distinguish a takeover from packet loss.
	for {
		_, _, err := a.ReadMessage()
		if websocket.IsCloseError(err, 4001) {
			break
		}
		if err != nil {
			t.Fatalf("superseded session close: %v", err)
		}
	}
	if !strings.Contains(string(readEvent(t, replacement, "chat.history")), "Alice") {
		t.Fatal("history not replayed")
	}
	readEvent(t, replacement, "lobby.state")
	// Malformed lobby payloads must not break the existing M0 connection protocol.
	sendEvent(t, replacement, "profile.update", map[string]any{"nickname": 123})
	if !strings.Contains(string(readEvent(t, replacement, "server.error")), "invalid_payload") {
		t.Fatal("invalid fields not rejected")
	}
	sendEvent(t, replacement, "client.ping", map[string]any{})
	if string(readEvent(t, replacement, "server.pong")) != "{}" {
		t.Fatal("M0 ping changed")
	}
	sendEvent(t, replacement, "session.leave", map[string]any{})
	readEvent(t, replacement, "session.left")
	for {
		_ = json.Unmarshal(readEvent(t, b, "lobby.state"), &state)
		if state.PlayerCount == 1 {
			break
		}
	}
	if state.LeaderID != state.Players[0].ID || state.Players[0].Nickname != "Bob" {
		t.Fatal("leader did not transfer")
	}
}

package httpserver

import (
	"encoding/json"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"

	"bomberman-dom/backend/internal/ws"
	"github.com/gorilla/websocket"
)

func foundation(t *testing.T) (*httptest.Server, *ws.Handler) {
	t.Helper()
	logger := slog.New(slog.NewTextHandler(io.Discard, nil))
	sockets := ws.NewHandler(logger)
	server := httptest.NewServer(New(":0", "../../../frontend", sockets, logger).Handler)
	t.Cleanup(func() { sockets.Close(); server.Close() })
	return server, sockets
}

func dial(t *testing.T, server *httptest.Server) *websocket.Conn {
	t.Helper()
	conn, _, err := websocket.DefaultDialer.Dial("ws"+strings.TrimPrefix(server.URL, "http")+"/ws", http.Header{"Origin": {server.URL}})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { conn.Close() })
	return conn
}

func TestStaticFrontend(t *testing.T) {
	server, _ := foundation(t)
	for _, path := range []string{"/", "/css/main.css", "/src/main.js", "/src/net/websocket.js", "/src/screens/landing.js", "/framework/index.js", "/framework/dom.js", "/framework/events.js", "/framework/state.js", "/framework/router.js"} {
		t.Run(path, func(t *testing.T) {
			response, err := http.Get(server.URL + path)
			if err != nil {
				t.Fatal(err)
			}
			defer response.Body.Close()
			body, err := io.ReadAll(response.Body)
			if err != nil || response.StatusCode != http.StatusOK || len(body) == 0 {
				t.Fatalf("asset %s: status=%d bytes=%d error=%v", path, response.StatusCode, len(body), err)
			}
			if path == "/" && !strings.Contains(string(body), "Bomberman-DOM") {
				t.Fatal("missing application title")
			}
		})
	}
}

func TestProtocolAndRecovery(t *testing.T) {
	server, _ := foundation(t)
	conn := dial(t, server)
	cases := []struct {
		name, data, code string
		kind             int
	}{
		{"ping", `{"type":"client.ping","payload":{}}`, "", websocket.TextMessage},
		{"broken json", `{`, "invalid_json", websocket.TextMessage},
		{"wrong type", `{"type":12,"payload":{}}`, "invalid_json", websocket.TextMessage},
		{"null", `null`, "invalid_message", websocket.TextMessage},
		{"missing payload", `{"type":"client.ping"}`, "invalid_message", websocket.TextMessage},
		{"array payload", `{"type":"client.ping","payload":[]}`, "invalid_message", websocket.TextMessage},
		{"null payload", `{"type":"client.ping","payload":null}`, "invalid_message", websocket.TextMessage},
		{"missing type", `{"payload":{}}`, "invalid_message", websocket.TextMessage},
		{"unknown type", `{"type":"lobby.join","payload":{}}`, "unsupported_type", websocket.TextMessage},
		{"binary", `{}`, "invalid_message", websocket.BinaryMessage},
		{"ping after errors", `{"type":"client.ping","payload":{}}`, "", websocket.TextMessage},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			if err := conn.WriteMessage(tc.kind, []byte(tc.data)); err != nil {
				t.Fatal(err)
			}
			_ = conn.SetReadDeadline(time.Now().Add(2 * time.Second))
			var response ws.Message
			if err := conn.ReadJSON(&response); err != nil {
				t.Fatal(err)
			}
			if tc.code == "" {
				if response.Type != "server.pong" || string(response.Payload) != "{}" {
					t.Fatalf("unexpected pong: %+v", response)
				}
				return
			}
			var payload struct{ Code, Message string }
			if err := json.Unmarshal(response.Payload, &payload); err != nil {
				t.Fatal(err)
			}
			if response.Type != "server.error" || payload.Code != tc.code || payload.Message == "" {
				t.Fatalf("unexpected error: %+v %s", response, response.Payload)
			}
		})
	}
}

func TestCrossOriginRejected(t *testing.T) {
	server, _ := foundation(t)
	conn, response, err := websocket.DefaultDialer.Dial("ws"+strings.TrimPrefix(server.URL, "http")+"/ws", http.Header{"Origin": {"https://untrusted.example"}})
	if conn != nil {
		conn.Close()
	}
	if response != nil {
		defer response.Body.Close()
	}
	if err == nil || response == nil || response.StatusCode != http.StatusForbidden {
		t.Fatalf("expected forbidden origin, got response=%v error=%v", response, err)
	}
}

func TestShutdownClosesConnectionsAndRejectsUpgrades(t *testing.T) {
	server, sockets := foundation(t)
	conn := dial(t, server)
	done := make(chan struct{})
	go func() { sockets.Close(); close(done) }()
	select {
	case <-done:
	case <-time.After(3 * time.Second):
		t.Fatal("shutdown did not drain connections")
	}
	_ = conn.SetReadDeadline(time.Now().Add(time.Second))
	if _, _, err := conn.ReadMessage(); !websocket.IsCloseError(err, websocket.CloseGoingAway) {
		t.Fatalf("expected going-away close, got %v", err)
	}
	response, err := http.Get(server.URL + "/ws")
	if err != nil {
		t.Fatal(err)
	}
	defer response.Body.Close()
	if response.StatusCode != http.StatusServiceUnavailable {
		t.Fatalf("expected 503, got %d", response.StatusCode)
	}
}

func TestConcurrentConnections(t *testing.T) {
	server, _ := foundation(t)
	var wg sync.WaitGroup
	for range 4 {
		conn := dial(t, server)
		wg.Add(1)
		go func() {
			defer wg.Done()
			if err := conn.WriteJSON(ws.Message{Type: "client.ping", Payload: json.RawMessage(`{}`)}); err != nil {
				t.Error(err)
				return
			}
			_ = conn.SetReadDeadline(time.Now().Add(2 * time.Second))
			var response ws.Message
			if err := conn.ReadJSON(&response); err != nil || response.Type != "server.pong" {
				t.Errorf("ping failed: response=%+v error=%v", response, err)
			}
		}()
	}
	wg.Wait()
}

func TestOversizedMessageClosesOnlyItsConnection(t *testing.T) {
	server, _ := foundation(t)
	conn := dial(t, server)
	if err := conn.WriteMessage(websocket.TextMessage, []byte(strings.Repeat("x", 4097))); err != nil {
		t.Fatal(err)
	}
	_ = conn.SetReadDeadline(time.Now().Add(2 * time.Second))
	if _, _, err := conn.ReadMessage(); !websocket.IsCloseError(err, websocket.CloseMessageTooBig) {
		t.Fatalf("expected message-too-big close, got %v", err)
	}
	other := dial(t, server)
	if err := other.WriteMessage(websocket.TextMessage, []byte(`{"type":"client.ping","payload":{}}`)); err != nil {
		t.Fatal(err)
	}
	_ = other.SetReadDeadline(time.Now().Add(2 * time.Second))
	var response ws.Message
	if err := other.ReadJSON(&response); err != nil || response.Type != "server.pong" {
		t.Fatalf("server did not survive oversized message: %+v, %v", response, err)
	}
}

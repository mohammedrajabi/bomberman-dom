package ws

import (
	"encoding/json"
	"log/slog"
	"net/http"
	"strings"
	"sync"
	"time"

	"github.com/gorilla/websocket"
)

// Message is the shared envelope for current and future protocol messages.
type Message struct {
	Type    string          `json:"type"`
	Payload json.RawMessage `json:"payload"`
}

type Handler struct {
	logger  *slog.Logger
	mu      sync.Mutex                   // Mutex is locking mechanism
	clients map[*websocket.Conn]struct{} // We use empty struct instead of bool because we only wants to know whether a connection exists without additional info.
	closing bool                         // Tracks whether the WebSocket handler is shutting down.
	wg      sync.WaitGroup               // A WaitGroup allows the program to wait until tracked goroutines finish their execution.
}

// Return WebSocket handler
func NewHandler(logger *slog.Logger) *Handler {
	// You might notice that mu, closing, and wg are not initialized explicitly.
	// That's because Go automatically assigns their zero values.
	return &Handler{logger: logger, clients: make(map[*websocket.Conn]struct{})}
}

// this method is automatically called by Go's HTTP server when an incoming HTTP request is routed to handler.
func (h *Handler) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	// The default Gorilla origin check accepts only same-host browser origins.
	upgrader := websocket.Upgrader{HandshakeTimeout: 5 * time.Second}
	h.mu.Lock()
	if h.closing {
		h.mu.Unlock()
		http.Error(w, "server is shutting down", http.StatusServiceUnavailable)
		return
	}
	conn, err := upgrader.Upgrade(w, r, nil)
	if err != nil {
		h.mu.Unlock()
		h.logger.Debug("websocket upgrade rejected", "error", err)
		return
	}
	h.clients[conn] = struct{}{}
	h.wg.Add(1)
	h.mu.Unlock()
	h.logger.Info("websocket connected", "remote", r.RemoteAddr)

	defer func() {
		conn.Close()
		h.mu.Lock()
		delete(h.clients, conn)
		h.mu.Unlock()
		h.logger.Info("websocket disconnected", "remote", r.RemoteAddr)
		h.wg.Done()
	}()

	/*
		The part below is responsible for continuously
		receiving, validating, and responding to WebSocket messages after a connection has been established.
	*/
	conn.SetReadLimit(4096)
	// One handler owns all data writes; shutdown uses only concurrency-safe control writes.
	for {
		kind, data, err := conn.ReadMessage() // This blocks execution until a message arrives or an error occurs.
		if err != nil {
			if websocket.IsUnexpectedCloseError(err, websocket.CloseNormalClosure, websocket.CloseGoingAway) {
				h.logger.Debug("websocket read ended", "error", err)
			}
			return
		}

		response := Message{Type: "server.pong", Payload: json.RawMessage(`{}`)}

		var incoming Message
		switch {
		case kind != websocket.TextMessage:
			response = errorMessage("invalid_message", "Send a text JSON message.")
		case json.Unmarshal(data, &incoming) != nil:
			response = errorMessage("invalid_json", "Message must be valid JSON with a string type.")
		case strings.TrimSpace(incoming.Type) == "" || !isObject(incoming.Payload):
			response = errorMessage("invalid_message", "Message requires a nonempty type and an object payload.")
		case incoming.Type != "client.ping":
			response = errorMessage("unsupported_type", "Unsupported message type: "+incoming.Type)
		}

		// Gives the server five seconds to complete subsequent writes to the WebSocket connection.
		if err := conn.SetWriteDeadline(time.Now().Add(5 * time.Second)); err != nil {
			return
		}

		if err := conn.WriteJSON(response); err != nil {
			return
		}
	}
}

func isObject(raw json.RawMessage) bool {
	trimmed := strings.TrimSpace(string(raw))
	return len(trimmed) > 0 && trimmed[0] == '{'
}

func errorMessage(code, message string) Message {
	payload, _ := json.Marshal(struct {
		Code    string `json:"code"`
		Message string `json:"message"`
	}{code, message})
	return Message{Type: "server.error", Payload: payload}
}

// This method is responsible for shutting down all WebSocket connections safely before the HTTP server shuts down.
func (h *Handler) Close() {
	h.mu.Lock()
	h.closing = true

	// Create a slice of connections
	clients := make([]*websocket.Conn, 0, len(h.clients))
	for conn := range h.clients {
		clients = append(clients, conn)
	}
	h.mu.Unlock()

	// Send a WebSocket close message
	for _, conn := range clients {
		_ = conn.WriteControl(
			websocket.CloseMessage,
			websocket.FormatCloseMessage(
				websocket.CloseGoingAway,
				"server shutting down",
			),
			time.Now().Add(time.Second))
		conn.Close()
	}

	h.wg.Wait()
}

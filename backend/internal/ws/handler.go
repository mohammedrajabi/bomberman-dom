package ws

import (
	"encoding/json"
	"log/slog"
	"net/http"
	"strings"
	"sync"
	"time"

	"bomberman-dom/backend/internal/game"
	"bomberman-dom/backend/internal/lobby"
	"bomberman-dom/backend/internal/tutorial"

	"github.com/gorilla/websocket"
)

// Message is the shared envelope for current and future protocol messages.
type Message struct {
	Type    string          `json:"type"`
	Payload json.RawMessage `json:"payload"`
}

type Handler struct {
	logger   *slog.Logger
	mu       sync.Mutex                   // Mutex is locking mechanism
	clients  map[*websocket.Conn]struct{} // We use empty struct instead of bool because we only wants to know whether a connection exists without additional info.
	closing  bool                         // Tracks whether the WebSocket handler is shutting down.
	wg       sync.WaitGroup               // A WaitGroup allows the program to wait until tracked goroutines finish their execution.
	lobby    *lobby.Manager
	training *tutorial.Manager // Private tutorial sessions, one per connection.
	stop     chan struct{}
	stopOnce sync.Once // mechanism that guarantees a particular operation executes only once
}

// Return WebSocket handler
func NewHandler(logger *slog.Logger) *Handler {
	// You might notice that mu, closing, and wg are not initialized explicitly.
	// That's because Go automatically assigns their zero values.
	h := &Handler{logger: logger, clients: make(map[*websocket.Conn]struct{}), lobby: lobby.New(), training: tutorial.New(), stop: make(chan struct{})}
	h.wg.Add(1)

	// One clock advances both the lobby and active match at 20 Hz.
	go func() {
		/* Why use a ticker for Bomberman?
		Imagine two players join the waiting lobby.
		The server needs to monitor the waiting period and eventually start the countdown, even if neither player sends another WebSocket message.
		Without the background goroutine, lobby updates might depend on receiving messages from players.
		With the ticker, the server checks lobby and game state independently at the fixed timestep. */
		defer h.wg.Done()
		ticker := time.NewTicker(game.Step)
		defer ticker.Stop()
		for {
			select {
			case now := <-ticker.C:
				h.lobby.Tick(now)
				h.training.Tick(now)
			case <-h.stop:
				return
			}
		}
	}()
	return h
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

	client := &peer{conn: conn, out: make(chan Message, 128), done: make(chan struct{})}

	writerDone := make(chan struct{})

	// Start a dedicated goroutine to handle outgoing WebSocket messages.
	go func() {
		defer close(writerDone)
		client.writeLoop()
	}()

	defer func() {
		client.Close()
		<-writerDone
		h.lobby.Disconnect(client, time.Now())
		h.training.End(client)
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

	// Limit incoming messages to 4 KiB.
	conn.SetReadLimit(4096)

	// Set the initial read deadline to detect unresponsive clients.
	_ = conn.SetReadDeadline(time.Now().Add(25 * time.Second))

	// Extend the read deadline whenever a Pong is received.
	conn.SetPongHandler(func(string) error {
		return conn.SetReadDeadline(time.Now().Add(25 * time.Second))
	})

	// A single writer goroutine owns data writes, including lobby broadcasts.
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
		case incoming.Type == "tutorial.start" && h.lobby.Registered(client):
			response = errorMessage("in_lobby", "Leave the lobby before starting the tutorial.")
		case incoming.Type != "client.ping":
			// A connection is either training or in the lobby, never both.
			if h.training.Owns(client, incoming.Type) {
				h.training.Handle(client, incoming.Type, incoming.Payload, time.Now())
				continue
			}
			if incoming.Type == "session.join" || incoming.Type == "session.resume" {
				h.training.End(client)
			}
			// Forwards valid non-ping messages to h.lobby.Handle().
			h.lobby.Handle(client, incoming.Type, incoming.Payload, time.Now())
			continue
		}

		// Queue the error or pong response for the client's writer goroutine.
		client.enqueue(response)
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
	h.stopOnce.Do(func() { close(h.stop) })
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

// The queue is never closed: senders can race shutdown without panicking.
// This peer struct represents an individual WebSocket client and manages its connection, outgoing messages, and shutdown process.
type peer struct {
	replaced bool // Written before closing done, read by the writer after receiving done.
	conn     *websocket.Conn
	out      chan Message  // A channel used to queue outgoing messages before sending them to the client.
	done     chan struct{} // A channel used to signal that the peer is shutting down.
	once     sync.Once     // Ensures that the shutdown operation executes only once, preventing problems such as closing an already closed channel.
}

func (p *peer) Send(event string, payload any) {
	data, err := json.Marshal(payload)
	if err != nil {
		p.Close()
		return
	}
	p.enqueue(Message{Type: event, Payload: data})
}

func (p *peer) enqueue(message Message) {
	// Ignore messages if the peer is already closed.
	select {
	case <-p.done:
		return
	default:
	}

	// Go attempts to add the message to the channel immediately.
	// If it cannot, it executes default instead of waiting.
	select {
	case p.out <- message:
	default:
		p.Close() // Disconnect slow consumers instead of stalling every player.
	}
}

func (p *peer) Close() {
	p.once.Do(func() { close(p.done); p.conn.Close() })
}

// Notify a superseded tab so automatic retries cannot steal the session back.
func (p *peer) Replaced() {
	p.once.Do(func() {
		p.replaced = true
		close(p.done)
	})
}

func (p *peer) Active() bool {
	select {
	case <-p.done:
		return false
	default:
		return true
	}
}

// This writeLoop() method is responsible for sending outgoing WebSocket messages
// And checking whether the client connection is still alive.
func (p *peer) writeLoop() {
	defer p.conn.Close()
	defer p.Close()
	ticker := time.NewTicker(10 * time.Second)
	defer ticker.Stop()
	for {
		select {
		case <-p.done:
			if p.replaced {
				_ = p.conn.WriteControl(websocket.CloseMessage, websocket.FormatCloseMessage(4001, "session replaced"), time.Now().Add(time.Second))
			}
			return
		case message := <-p.out:
			// Set a five-second write deadline.
			if err := p.conn.SetWriteDeadline(time.Now().Add(5 * time.Second)); err != nil {
				return
			}

			// Send the message as JSON.
			if err := p.conn.WriteJSON(message); err != nil {
				return
			}
		case <-ticker.C: // Send a heartbeat every 10 seconds.
			// Detect half-open sockets so the 30-second grace period can begin.
			if err := p.conn.WriteControl(websocket.PingMessage, nil, time.Now().Add(5*time.Second)); err != nil {
				return
			}
		}
	}
}

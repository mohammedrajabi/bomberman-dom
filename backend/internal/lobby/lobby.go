// Package lobby owns the single shared, server-authoritative waiting room.
package lobby

import (
	"encoding/json"
	"math/rand/v2"
	"strings"
	"sync"
	"time"
	"unicode"
	"unicode/utf8"

	"bomberman-dom/backend/internal/game"
	"bomberman-dom/backend/internal/session"
)

const (
	WaitPeriod      = 20 * time.Second       // Waiting period before the game countdown begins.
	CountdownPeriod = 10 * time.Second       // Countdown duration before the game starts.
	RematchPeriod   = 20 * time.Second       // Voting window after the authoritative match result.
	HistoryLimit    = 50                     // Maximum number of chat messages retained in history.
	ChatInterval    = 750 * time.Millisecond // Minimum time between a player's chat messages to prevent spam.
)

// FinalePeriod is how long clients keep the arena up after the deciding hit
// (finaleMs in frontend/src/game/finale.js); the rematch vote starts after it.
const FinalePeriod = 2200 * time.Millisecond

// StartCountIn is the in-arena 3-2-1 before players can act. Tests that are
// not about the countdown set it to zero.
var StartCountIn = 3 * time.Second

// Peer represents a player's connection and defines how to send messages, close the connection, and check if it is active.
// Peer implementations must enqueue without blocking and must be comparable.
// Slow clients are disconnected by the transport, never allowed to stall the lobby.
type Peer interface {
	Send(string, any)
	Replaced()
	Active() bool
}

type Player = game.Identity

type member struct {
	Player
	// these fields are unexported (first char lowercase) because we only use them in backend
	token    string // stores a unique session token used to identify a returning player after disconnection or page reload.
	peer     Peer   // Using Peer instead of *websocket.Conn keeps the lobby independent of WebSocket implementation details, making it easier to maintain and test.
	expires  time.Time
	lastChat time.Time
}

type ChatMessage struct {
	ID        string `json:"id"`
	PlayerID  string `json:"playerId"`
	Nickname  string `json:"nickname"`
	Text      string `json:"text"`
	Timestamp int64  `json:"timestamp"`
}

type Match struct {
	ID        string   `json:"id"`
	MapID     string   `json:"mapId"`
	Players   []Player `json:"players"`
	StartedAt int64    `json:"startedAt"`
}

type State struct {
	Mode              string       `json:"mode"`
	Difficulty        string       `json:"difficulty"`
	Players           []Player     `json:"players"`
	PlayerCount       int          `json:"playerCount"`
	ConnectedCount    int          `json:"connectedCount"`
	LeaderID          string       `json:"leaderId"`
	MapID             string       `json:"mapId"`
	Status            string       `json:"status"`
	WaitingDeadline   int64        `json:"waitingDeadline"`
	CountdownDeadline int64        `json:"countdownDeadline"`
	ServerTime        int64        `json:"serverTime"`
	Match             *Match       `json:"match,omitempty"`
	Result            *game.Result `json:"result,omitempty"`
	ReturnedPlayerIDs []string     `json:"returnedPlayerIds"`
	RematchDeadline   int64        `json:"rematchDeadline"`
	Rematching        bool         `json:"rematching"`
}

// Manager owns the multiplayer lobby state and the current match.
type Manager struct {
	mode, difficulty string
	mu               sync.Mutex
	players          []*member     // Registration order also determines leadership.
	watchers         map[Peer]bool // Tracks peers subscribed to lobby updates.
	history          []ChatMessage
	mapID            string
	waiting          time.Time
	countdown        time.Time
	match            *Match
	game             *game.Game // All access is serialized by mu, including simulation ticks.
	returned         map[string]bool
	resultAnnounced  bool
	rematchDeadline  time.Time
	rematching       bool
}

func New() *Manager {
	return &Manager{mode: "ffa", difficulty: "normal", watchers: make(map[Peer]bool), mapID: "starlight", history: []ChatMessage{}, returned: make(map[string]bool)}
}

// Helper function that sends an error response back to the client.
func failure(peer Peer, event, code, message string) {
	peer.Send(event, map[string]string{"code": code, "message": message})
}

// find returns the member connected through peer.
func (m *Manager) find(peer Peer) *member {
	for _, p := range m.players {
		if p.peer == peer {
			return p
		}
	}
	return nil
}

// "lin", "reboot" and "jack" are cosmetics the client unlocks (tutorial, a
// Hard Solo win, 100 crates); the server treats them like any other skin,
// one owner per lobby.
func validSkin(id string) bool {
	switch id {
	case "red", "blue", "green", "yellow", "purple", "pink", "lin", "reboot", "jack":
		return true
	}
	return false
}

func (m *Manager) validateProfile(nickname, skin string, self *member) (string, string) {
	if n := utf8.RuneCountInString(nickname); n < 2 || n > 16 || strings.ContainsFunc(nickname, unicode.IsControl) {
		return "invalid_nickname", "Nickname must contain 2–16 characters without control characters."
	}
	if !validSkin(skin) {
		return "invalid_skin", "Choose one of the available skins."
	}
	for _, p := range m.players {
		if p == self {
			continue
		}
		if strings.EqualFold(p.Nickname, nickname) {
			return "nickname_taken", "That nickname is already reserved."
		}
		if p.SkinID == skin {
			return "skin_taken", "That skin is already reserved."
		}
	}
	return "", ""
}

// Handle processes incoming application events, validates player actions,
// updates lobby state, and queues appropriate responses for clients.
func (m *Manager) Handle(peer Peer, event string, raw json.RawMessage, now time.Time) {
	m.mu.Lock()
	defer m.mu.Unlock()

	if !peer.Active() {
		return
	}

	// Advance the lobby state and notify watchers only if something changes.
	if m.advance(now) {
		m.broadcast(now)
	}

	// Handle movement inputs separately to avoid unnecessary lobby processing.
	if event == "game.input" {
		m.handleInput(peer, raw, now)
		return
	}
	if event == "game.bomb" || event == "game.detonate" || event == "game.return_to_lobby" || event == "game.rematch_vote" {
		m.handleCombat(peer, event, raw, now)
		return
	}

	var payload struct {
		Mode       string
		Difficulty string
		Nickname   string `json:"nickname"`
		SkinID     string `json:"skinId"`
		Token      string `json:"token"`
		MapID      string `json:"mapId"`
		Text       string `json:"text"`
	}

	if err := json.Unmarshal(raw, &payload); err != nil {
		failure(peer, "server.error", "invalid_payload", "Message payload fields have invalid types.")
		return
	}

	p := m.find(peer)

	// This is the main event-handling logic inside Handle().
	// It determines what action to perform based on the message type received from the frontend.
	switch event {
	case "lobby.mode_select", "lobby.start_solo":
		if !m.configure(peer, p, event, payload.Mode, payload.Difficulty, now) {
			return
		}
	case "lobby.watch":
		m.watchers[peer] = true
		peer.Send("lobby.state", m.snapshot(now))
		return
	case "session.join":
		if p != nil {
			failure(peer, "session.rejected", "already_joined", "You have already joined.")
			return
		}
		if m.match != nil || m.rematching {
			failure(peer, "session.rejected", "match_started", "Match in progress. Please wait until the lobby becomes available.")
			return
		}
		if len(m.players) >= 4 {
			failure(peer, "session.rejected", "lobby_full", "Lobby full. Try again when a reserved slot is released.")
			return
		}
		nickname := strings.TrimSpace(payload.Nickname)
		if code, message := m.validateProfile(nickname, payload.SkinID, nil); code != "" {
			failure(peer, "session.rejected", code, message)
			return
		}
		p = &member{Player: Player{ID: session.ID(), Nickname: nickname, SkinID: payload.SkinID, Connected: true}, token: session.Token(), peer: peer}

		m.players = append(m.players, p)
		m.watchers[peer] = true
		m.accept(peer, p)
	// Restore an existing player session using its token
	// and associate it with the new WebSocket connection.
	case "session.resume":
		var target *member
		for _, candidate := range m.players {
			if candidate.token == payload.Token {
				target = candidate
				break
			}
		}
		if target == nil {
			failure(peer, "session.rejected", "invalid_session", "Session expired or is no longer available. Please join again.")
			return
		}
		if p != nil && p != target {
			failure(peer, "session.rejected", "already_joined", "This connection already owns another player.")
			return
		}
		if old := target.peer; old != nil && old != peer {
			delete(m.watchers, old)
			old.Replaced()
		}
		target.peer, target.Connected, target.expires = peer, true, time.Time{}
		if m.game != nil {
			m.game.SetConnection(target.ID, true, false)
		}
		m.watchers[peer] = true
		m.accept(peer, target)
	case "profile.update", "lobby.map_select", "chat.send", "session.leave":
		if p == nil {
			failure(peer, "server.error", "not_registered", "Join the lobby before performing this action.")
			return
		}
		switch event {
		case "session.leave":
			m.remove(p)
			peer.Send("session.left", map[string]bool{"left": true})
		case "profile.update":
			if m.match != nil {
				failure(peer, "server.error", "match_started", "The match roster is frozen.")
				return
			}
			nickname := strings.TrimSpace(payload.Nickname)
			if code, message := m.validateProfile(nickname, payload.SkinID, p); code != "" {
				failure(peer, "server.error", code, message)
				return
			}
			p.Nickname, p.SkinID = nickname, payload.SkinID
		case "lobby.map_select":
			if m.match != nil {
				failure(peer, "server.error", "match_started", "The match map is frozen.")
				return
			}
			// only leader (first player joined) can change the map
			if m.players[0] != p {
				failure(peer, "server.error", "not_leader", "Only the lobby leader can change the map.")
				return
			}
			if payload.MapID != "starlight" && payload.MapID != "frost" && payload.MapID != "candy" {
				failure(peer, "server.error", "invalid_map", "Choose Classic, Forest, or Desert.")
				return
			}
			m.mapID = payload.MapID
		case "chat.send":
			text := strings.TrimSpace(payload.Text)
			if text == "" || utf8.RuneCountInString(text) > 300 {
				failure(peer, "server.error", "invalid_chat", "Enter a message containing 1–300 characters.")
				return
			}
			if !p.lastChat.IsZero() && now.Sub(p.lastChat) < ChatInterval {
				failure(peer, "server.error", "rate_limited", "Please wait a moment before sending another message.")
				return
			}
			p.lastChat = now
			message := ChatMessage{ID: session.ID(), PlayerID: p.ID, Nickname: p.Nickname, Text: text, Timestamp: now.UnixMilli()}
			m.history = append(m.history, message)
			if len(m.history) > HistoryLimit {
				m.history = append([]ChatMessage(nil), m.history[len(m.history)-HistoryLimit:]...)
			}
			// Only registered peers receive chat. Unregistered observers see skin availability only.
			m.sendPlayers("chat.message", message)
			return
		}
	default:
		failure(peer, "server.error", "unsupported_type", "Unsupported message type: "+event)
		return
	}

	m.advance(now)
	m.publishGame(now, false)
	m.broadcast(now)
}

// accept confirms the player's session and sends chat history
// and active match information if a match has already started.
func (m *Manager) accept(peer Peer, p *member) {
	peer.Send("session.accepted", map[string]string{"playerId": p.ID, "token": p.token})
	peer.Send("chat.history", map[string]any{"messages": append([]ChatMessage{}, m.history...)})
	if m.match != nil {
		peer.Send("game.started", m.game.Started())
		if result := m.game.Result(); result != nil {
			peer.Send("game.ended", result)
		}
	}
}

func (m *Manager) remove(target *member) {
	delete(m.returned, target.ID)
	if m.game != nil {
		m.game.SetConnection(target.ID, false, true)
	}
	for i, p := range m.players {
		if p == target {
			m.players = append(m.players[:i], m.players[i+1:]...)
			break
		}
	}
	if len(m.players) == 0 {
		m.waiting, m.countdown, m.match = time.Time{}, time.Time{}, nil
		m.game = nil
		m.returned, m.resultAnnounced = make(map[string]bool), false
		m.mode, m.difficulty = "ffa", "normal"
		m.mapID, m.history = "starlight", []ChatMessage{}
		m.rematchDeadline, m.rematching = time.Time{}, false
	}
}

func (m *Manager) Disconnect(peer Peer, now time.Time) {
	m.mu.Lock()
	defer m.mu.Unlock()
	delete(m.watchers, peer)
	if p := m.find(peer); p != nil {
		delete(m.returned, p.ID)
		p.peer, p.Connected, p.expires = nil, false, now.Add(session.GracePeriod)
		if m.game != nil {
			m.game.SetConnection(p.ID, false, false)
		}
		m.advance(now)
		m.broadcast(now)
	}
}

func (m *Manager) Tick(now time.Time) {
	m.mu.Lock()
	defer m.mu.Unlock()
	if m.advance(now) {
		m.broadcast(now)
	}
	if m.game != nil {
		m.publishGame(now, false)
	}
}

// Registered reports whether peer currently owns a lobby player.
func (m *Manager) Registered(peer Peer) bool {
	m.mu.Lock()
	defer m.mu.Unlock()
	return m.find(peer) != nil
}

// advance removes expired players, manages the lobby countdown,
// starts the match when conditions are met, and reports state changes.
func (m *Manager) advance(now time.Time) bool {
	changed := false
	for i := len(m.players) - 1; i >= 0; i-- {
		p := m.players[i]
		if !p.Connected && !now.Before(p.expires) {
			m.remove(p)
			changed = true
		}
	}
	if m.game != nil && m.game.Result() != nil {
		if m.mode != "ffa" {
			if m.allReturned() {
				m.returnToLobby()
				return true
			}
			return changed
		}
		if m.rematchDeadline.IsZero() {
			m.rematchDeadline = time.UnixMilli(m.game.Result().EndedAt).Add(FinalePeriod + RematchPeriod)
			changed = true
		}
		if len(m.players) < 2 || !now.Before(m.rematchDeadline) || m.allReturned() {
			m.finishRematch(now)
			changed = true
		}
	}
	if m.rematching && len(m.players) < 2 {
		m.finishRematch(now)
		changed = true
	}
	if m.match != nil || len(m.players) == 0 {
		return changed
	}
	connected := 0
	for _, p := range m.players {
		if p.Connected {
			connected++
		}
	}
	valid := connected >= 2
	full := connected == 4
	if m.mode == "solo" {
		valid = connected == 1 && len(m.players) == 1
	}
	if m.mode == "coop" {
		valid = connected == len(m.players) && connected >= 2 && connected <= 3
		full = connected == 3
	}
	// The waiting period only runs once at least two players (reserved slots
	// included) are in the lobby, so a lone player does not use it up.
	if len(m.players) < 2 || m.mode == "solo" {
		if !m.waiting.IsZero() {
			m.waiting = time.Time{}
			changed = true
		}
	} else if m.waiting.IsZero() {
		m.waiting = now.Add(WaitPeriod)
		changed = true
	}
	if !m.countdown.IsZero() && !valid {
		m.countdown = time.Time{}
		changed = true
	}
	if m.countdown.IsZero() && m.mode != "solo" && valid && (full || !now.Before(m.waiting)) {
		m.countdown = now.Add(CountdownPeriod)
		changed = true
	}
	if !m.countdown.IsZero() && !now.Before(m.countdown) {
		// Copy the roster and selected theme once. Later reconnects cannot mutate it.
		players := make([]Player, 0, len(m.players))
		for _, p := range m.players {
			players = append(players, p.Player)
		}
		m.match = &Match{ID: session.ID(), MapID: m.mapID, Players: players, StartedAt: now.UnixMilli()}
		if m.mode == "ffa" {
			m.game = game.New(m.match.ID, m.mapID, players, now, rand.Int64())
		} else {
			m.game = game.NewAIMatch(m.match.ID, m.mapID, players, now, rand.Int64(), m.mode, m.difficulty)
			m.match.Players = append(players, m.game.Started().Players[len(players)].Identity)
		}
		m.game.CountIn(StartCountIn)
		m.resultAnnounced = false
		m.rematching = false
		m.countdown = time.Time{}
		m.sendPlayers("game.started", m.game.Started())
		changed = true
	}
	return changed
}

// handleInput validates incoming player movement requests
// and forwards them to the game engine.
func (m *Manager) handleInput(peer Peer, raw json.RawMessage, now time.Time) {
	p := m.find(peer)
	if p == nil {
		failure(peer, "server.error", "not_registered", "Join the lobby before sending movement input.")
		return
	}
	if m.game == nil {
		failure(peer, "server.error", "not_in_match", "Movement is available after the match starts.")
		return
	}
	var input struct {
		Lives        *int    `json:"lives"`
		LifeSequence *uint64 `json:"lifeSequence"`
		MatchID      string  `json:"matchId"`
		Sequence     *uint64 `json:"sequence"`
		Direction    string  `json:"direction"`
		Moving       *bool   `json:"moving"`
	}
	if err := json.Unmarshal(raw, &input); err != nil || input.Sequence == nil || input.Moving == nil {
		failure(peer, "server.error", "invalid_input", "Input requires an integer sequence, direction, and boolean moving flag.")
		return
	}
	if input.MatchID != "" && input.MatchID != m.game.ID {
		failure(peer, "server.error", "wrong_match", "This input belongs to another match.")
		return
	}
	if !m.game.CurrentLife(p.ID, input.Lives, input.LifeSequence) {
		return
	}
	if code, message := m.game.Input(p.ID, game.Input{Sequence: *input.Sequence, Direction: input.Direction, Moving: *input.Moving}, now); code != "" {
		failure(peer, "server.error", code, message)
	}
}

func millis(t time.Time) int64 {
	if t.IsZero() {
		return 0
	}
	return t.UnixMilli()
}

// snapshot collects the current lobby state, including players,
// leadership, map selection, countdown deadlines, and match status.
func (m *Manager) snapshot(now time.Time) State {
	state := State{Mode: m.mode, Difficulty: m.difficulty, Players: []Player{}, PlayerCount: len(m.players), MapID: m.mapID, Status: "waiting", WaitingDeadline: millis(m.waiting), CountdownDeadline: millis(m.countdown), RematchDeadline: millis(m.rematchDeadline), ServerTime: now.UnixMilli(), Match: m.match}
	state.ReturnedPlayerIDs = []string{}
	state.Rematching = m.rematching
	for _, p := range m.players {
		state.Players = append(state.Players, p.Player)
		if m.returned[p.ID] {
			state.ReturnedPlayerIDs = append(state.ReturnedPlayerIDs, p.ID)
		}
		if p.Connected {
			state.ConnectedCount++
		}
	}
	if len(m.players) > 0 {
		state.LeaderID = m.players[0].ID
	}
	if !m.countdown.IsZero() {
		state.Status = "countdown"
	}
	if m.match != nil {
		state.Status = "started"
	}
	if m.game != nil && m.game.Result() != nil {
		state.Status, state.Result = "ended", m.game.Result()
	}
	return state
}

func (m *Manager) allReturned() bool {
	if len(m.players) == 0 {
		return false
	}
	for _, p := range m.players {
		if !p.Connected || !m.returned[p.ID] {
			return false
		}
	}
	return true
}

func (m *Manager) handleCombat(peer Peer, event string, raw json.RawMessage, now time.Time) {
	p := m.find(peer)
	if p == nil {
		failure(peer, "server.error", "not_registered", "Join the lobby before performing this action.")
		return
	}
	if m.game == nil {
		failure(peer, "server.error", "not_in_match", "There is no active match.")
		return
	}
	var payload struct {
		Lives        *int    `json:"lives"`
		LifeSequence *uint64 `json:"lifeSequence"`
		MatchID      string  `json:"matchId"`
		PlayAgain    *bool   `json:"playAgain"`
	}
	if err := json.Unmarshal(raw, &payload); err != nil {
		failure(peer, "server.error", "invalid_payload", "matchId must be a string.")
		return
	}
	if payload.MatchID != "" && payload.MatchID != m.game.ID {
		failure(peer, "server.error", "wrong_match", "This action belongs to another match.")
		return
	}
	if event == "game.bomb" || event == "game.detonate" {
		if !m.game.CurrentLife(p.ID, payload.Lives, payload.LifeSequence) {
			return
		}
		action := m.game.PlaceBomb
		if event == "game.detonate" {
			action = m.game.Detonate
		}
		if code, message := action(p.ID, now); code != "" {
			failure(peer, "server.error", code, message)
			return
		}
		m.publishGame(now, true)
		return
	}
	if m.game.Result() == nil {
		failure(peer, "server.error", "match_not_ended", "Wait for the match results before returning.")
		return
	}
	if payload.MatchID == "" {
		failure(peer, "server.error", "invalid_payload", "Returning requires the completed matchId.")
		return
	}
	if m.mode != "ffa" && event == "game.rematch_vote" {
		failure(peer, "server.error", "invalid_mode", "Return to the lobby to play again.")
		return
	}
	if event == "game.rematch_vote" && payload.PlayAgain == nil {
		failure(peer, "server.error", "invalid_payload", "Voting requires a boolean playAgain.")
		return
	}
	vote := event == "game.return_to_lobby" || *payload.PlayAgain
	if m.returned[p.ID] == vote {
		return
	}
	if vote {
		m.returned[p.ID] = true
	} else {
		delete(m.returned, p.ID)
	}
	m.advance(now)
	m.broadcast(now)
}

// Enqueue ordered events, a complete snapshot, then the single terminal result.
func (m *Manager) publishGame(now time.Time, snapshot bool) {
	if m.game == nil {
		return
	}
	// Only a fixed simulation step resolves results, after its entire damage and
	// forfeit batch. Commands within one step cannot announce an early winner.
	snapshot = m.game.Advance(now) || snapshot
	for _, event := range m.game.TakeEvents() {
		m.sendPlayers("game.event", event)
	}
	result := m.game.Result()
	announce := result != nil && !m.resultAnnounced
	if snapshot || announce {
		m.sendPlayers("game.snapshot", m.game.Snapshot())
	}
	if announce {
		m.resultAnnounced = true
		if m.mode == "ffa" {
			m.rematchDeadline = time.UnixMilli(result.EndedAt).Add(FinalePeriod + RematchPeriod)
		}
		m.sendPlayers("game.ended", result)
		m.broadcast(now)
	}
}

// sendPlayers sends one event to every registered player who is connected.
func (m *Manager) sendPlayers(event string, payload any) {
	for _, p := range m.players {
		if p.peer != nil {
			p.peer.Send(event, payload)
		}
	}
}

// broadcast sends the latest lobby state and countdown information to all subscribed peers.
func (m *Manager) broadcast(now time.Time) {
	state := m.snapshot(now)
	for peer := range m.watchers {
		peer.Send("lobby.state", state)
		peer.Send("lobby.countdown", map[string]any{"status": state.Status, "deadline": state.CountdownDeadline, "waitingDeadline": state.WaitingDeadline, "serverTime": state.ServerTime})
	}
}

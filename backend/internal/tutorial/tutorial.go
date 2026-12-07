// Package tutorial runs private, single-learner training sessions. Each
// session plays real game stages on the server, so movement, bombs, power-ups
// and sudden death follow exactly the rules of a lobby match. A step finishes
// only when the server observes it: a tile reached, a crate destroyed, every
// power-up collected, a detonation, the dummy eliminated.
package tutorial

import (
	"encoding/json"
	"sync"
	"time"

	"bomberman-dom/backend/internal/game"
	"bomberman-dom/backend/internal/session"
)

// Peer is the connection a session sends to. It matches lobby.Peer.
type Peer interface {
	Send(event string, value any)
	Active() bool
}

// Step waits for one condition; the client owns its text and voice-over.
type Step struct {
	ID     string     `json:"id"`
	Stage  string     `json:"stage"`
	Wait   string     `json:"wait"` // continue, reach, crate, collect, detonate, sudden, win, finish
	Target *game.Cell `json:"target,omitempty"`
}

var Steps = []Step{
	{ID: "welcome", Stage: "basics", Wait: "continue"},
	{ID: "move", Stage: "basics", Wait: "reach", Target: &game.Cell{X: 4, Y: 1}},
	{ID: "bomb", Stage: "basics", Wait: "crate"},
	{ID: "rules", Stage: "basics", Wait: "continue"},
	{ID: "powerups", Stage: "powerups", Wait: "collect"},
	{ID: "detonate", Stage: "powerups", Wait: "detonate"},
	{ID: "sudden-intro", Stage: "sudden", Wait: "continue"},
	{ID: "sudden", Stage: "sudden", Wait: "sudden"},
	{ID: "victory", Stage: "victory", Wait: "win"},
	{ID: "complete", Stage: "victory", Wait: "finish"},
}

const (
	// A finished step stays on screen this long so the learner sees the tick.
	Pause = 1200 * time.Millisecond
	// The sudden death demo: announcement lead and the time the ring takes to close.
	demoLead = 3500 * time.Millisecond
	demoSpan = 6 * time.Second
)

// StepState is sent whenever the step, its progress or its completion changes.
type StepState struct {
	Step
	Index    int  `json:"index"`
	Total    int  `json:"total"`
	Progress int  `json:"progress"`
	Goal     int  `json:"goal"`
	Done     bool `json:"done"`
}

type learnerSession struct {
	peer      Peer
	learner   game.Identity
	step      int
	game      *game.Game
	progress  int
	detonated bool
	passed    time.Time // When the current step's condition was met.
	demoDone  time.Time
}

type Manager struct {
	mu       sync.Mutex
	sessions map[Peer]*learnerSession
}

func New() *Manager { return &Manager{sessions: map[Peer]*learnerSession{}} }

// Owns reports whether event belongs to the tutorial: every tutorial.* event,
// and gameplay commands from a connection that is in a tutorial.
func (m *Manager) Owns(peer Peer, event string) bool {
	switch event {
	case "tutorial.start", "tutorial.next", "tutorial.leave":
		return true
	case "game.input", "game.bomb", "game.detonate":
		m.mu.Lock()
		defer m.mu.Unlock()
		return m.sessions[peer] != nil
	}
	return false
}

// Active reports whether peer is in a tutorial.
func (m *Manager) Active(peer Peer) bool {
	m.mu.Lock()
	defer m.mu.Unlock()
	return m.sessions[peer] != nil
}

// End drops a learner's session without a reply (disconnects, joining the lobby).
func (m *Manager) End(peer Peer) {
	m.mu.Lock()
	defer m.mu.Unlock()
	delete(m.sessions, peer)
}

func failure(peer Peer, code, message string) {
	peer.Send("server.error", map[string]string{"code": code, "message": message})
}

func (m *Manager) Handle(peer Peer, event string, raw json.RawMessage, now time.Time) {
	m.mu.Lock()
	defer m.mu.Unlock()
	if !peer.Active() {
		return
	}
	s := m.sessions[peer]
	var payload struct {
		SkinID       string  `json:"skinId"`
		MatchID      string  `json:"matchId"`
		Lives        *int    `json:"lives"`
		LifeSequence *uint64 `json:"lifeSequence"`
		Sequence     *uint64 `json:"sequence"`
		Direction    string  `json:"direction"`
		Moving       *bool   `json:"moving"`
	}
	if err := json.Unmarshal(raw, &payload); err != nil {
		failure(peer, "invalid_payload", "Message payload fields have invalid types.")
		return
	}
	switch event {
	case "tutorial.start":
		skin := payload.SkinID
		if !validSkin(skin) {
			skin = "red"
		}
		s = &learnerSession{peer: peer, learner: game.Identity{ID: session.ID(), Nickname: "Trainee", SkinID: skin, Connected: true}}
		m.sessions[peer] = s
		m.enter(s, 0, now)
		return
	case "tutorial.leave":
		delete(m.sessions, peer)
		peer.Send("tutorial.left", struct{}{})
		return
	}
	if s == nil {
		failure(peer, "not_in_tutorial", "Start the tutorial first.")
		return
	}
	if payload.MatchID != "" && payload.MatchID != s.game.ID {
		return // A command from the previous stage; the new stage already replaced it.
	}
	switch event {
	case "tutorial.next":
		if Steps[s.step].Wait == "continue" && s.passed.IsZero() {
			m.enter(s, s.step+1, now)
		}
	case "game.input":
		if payload.Sequence == nil || payload.Moving == nil {
			failure(peer, "invalid_input", "Input requires an integer sequence, direction, and boolean moving flag.")
			return
		}
		if !s.game.CurrentLife(s.learner.ID, payload.Lives, payload.LifeSequence) {
			return
		}
		if code, message := s.game.Input(s.learner.ID, game.Input{Sequence: *payload.Sequence, Direction: payload.Direction, Moving: *payload.Moving}, now); code != "" {
			failure(peer, code, message)
		}
	case "game.bomb", "game.detonate":
		if !s.game.CurrentLife(s.learner.ID, payload.Lives, payload.LifeSequence) {
			return
		}
		action := s.game.PlaceBomb
		if event == "game.detonate" {
			action = s.game.Detonate
		}
		if code, message := action(s.learner.ID, now); code != "" {
			failure(peer, code, message)
			return
		}
		m.publish(s, now, true)
	}
}

// Tick advances every tutorial at the shared 20 Hz step.
func (m *Manager) Tick(now time.Time) {
	m.mu.Lock()
	defer m.mu.Unlock()
	for peer, s := range m.sessions {
		if !peer.Active() {
			delete(m.sessions, peer)
			continue
		}
		m.publish(s, now, false)
		m.check(s, now)
	}
}

func (m *Manager) publish(s *learnerSession, now time.Time, force bool) {
	changed := s.game.Advance(now) || force
	for _, event := range s.game.TakeEvents() {
		if event.Event == "bomb.detonated" {
			s.detonated = true
		}
		s.peer.Send("game.event", event)
	}
	if changed {
		s.peer.Send("game.snapshot", s.game.Snapshot())
	}
}

// check finishes the current step once the server sees its goal reached.
func (m *Manager) check(s *learnerSession, now time.Time) {
	step := Steps[s.step]
	if !s.passed.IsZero() {
		if !now.Before(s.passed.Add(Pause)) {
			m.enter(s, s.step+1, now)
		}
		return
	}
	state := s.game.Snapshot()
	var learner game.Player
	for _, p := range state.Players {
		if p.ID == s.learner.ID {
			learner = p
		}
	}
	done := false
	switch step.Wait {
	case "reach":
		done = int(learner.X) == step.Target.X && int(learner.Y) == step.Target.Y
	case "crate":
		done = len(state.DestroyedBlocks) > 0
	case "collect":
		if got := s.goal() - len(state.Powerups); got != s.progress {
			s.progress = got
			done = got >= s.goal()
			if !done {
				m.sendStep(s)
			}
		}
	case "detonate":
		done = s.detonated
	case "sudden":
		if s.demoDone.IsZero() && s.game.ClosingDone() {
			s.demoDone = now
		}
		if !s.demoDone.IsZero() && now.Sub(s.demoDone) >= time.Second {
			s.game.StopClock()
			s.peer.Send("tutorial.clock", map[string]any{"clock": nil, "serverTime": now.UnixMilli()})
			done = true
		}
	case "win":
		result := s.game.Result()
		done = result != nil && result.WinnerID == s.learner.ID
	}
	if done {
		s.passed = now
		m.sendStep(s)
	}
}

func (s *learnerSession) goal() int {
	if Steps[s.step].Wait == "collect" {
		return 8
	}
	return 0
}

// enter starts step index, building a new stage when the layout changes.
func (m *Manager) enter(s *learnerSession, index int, now time.Time) {
	if index >= len(Steps) {
		return
	}
	step := Steps[index]
	if s.game == nil || Steps[s.step].Stage != step.Stage {
		s.game = game.NewTutorial(session.ID(), s.learner, step.Stage, now)
		s.peer.Send("tutorial.stage", s.game.Started())
	}
	s.step, s.progress, s.passed, s.detonated, s.demoDone = index, 0, time.Time{}, false, time.Time{}
	m.sendStep(s)
	if step.Wait == "sudden" {
		clock := s.game.StartSuddenDeathDemo(now, demoLead, demoSpan)
		s.peer.Send("tutorial.clock", map[string]any{"clock": clock, "serverTime": now.UnixMilli()})
	}
}

func (m *Manager) sendStep(s *learnerSession) {
	s.peer.Send("tutorial.step", StepState{Step: Steps[s.step], Index: s.step, Total: len(Steps), Progress: s.progress, Goal: s.goal(), Done: !s.passed.IsZero()})
}

func validSkin(id string) bool {
	switch id {
	case "red", "blue", "green", "yellow", "purple", "pink", "lin", "reboot", "jack":
		return true
	}
	return false
}

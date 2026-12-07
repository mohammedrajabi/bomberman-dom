package tutorial

import (
	"encoding/json"
	"sync"
	"testing"
	"time"

	"bomberman-dom/backend/internal/game"
)

type fakePeer struct {
	mu       sync.Mutex
	messages []struct {
		event string
		value any
	}
}

func (p *fakePeer) Active() bool { return true }
func (p *fakePeer) Send(event string, value any) {
	p.mu.Lock()
	defer p.mu.Unlock()
	p.messages = append(p.messages, struct {
		event string
		value any
	}{event, value})
}
func (p *fakePeer) last(event string) any {
	p.mu.Lock()
	defer p.mu.Unlock()
	for i := len(p.messages) - 1; i >= 0; i-- {
		if p.messages[i].event == event {
			return p.messages[i].value
		}
	}
	return nil
}

type learnerRun struct {
	t     *testing.T
	m     *Manager
	peer  *fakePeer
	now   time.Time
	order uint64
}

func (r *learnerRun) send(event string, payload any) {
	raw, _ := json.Marshal(payload)
	r.m.Handle(r.peer, event, raw, r.now)
}

func (r *learnerRun) step() StepState { return r.peer.last("tutorial.step").(StepState) }

func (r *learnerRun) self() game.Player {
	r.m.mu.Lock()
	defer r.m.mu.Unlock()
	s := r.m.sessions[r.peer]
	for _, p := range s.game.Snapshot().Players {
		if p.ID == s.learner.ID {
			return p
		}
	}
	r.t.Fatal("learner missing")
	return game.Player{}
}

func (r *learnerRun) tick(d time.Duration) {
	for end := r.now.Add(d); r.now.Before(end); {
		r.now = r.now.Add(game.Step)
		r.m.Tick(r.now)
	}
}

// passed reports whether p reached or overshot the centre of tile x,y.
func passed(p game.Player, direction string, x, y int) bool {
	cx, cy := float64(x)+.5, float64(y)+.5
	switch direction {
	case "right":
		return int(p.Y) == y && p.X >= cx
	case "left":
		return int(p.Y) == y && p.X <= cx
	case "down":
		return int(p.X) == x && p.Y >= cy
	default:
		return int(p.X) == x && p.Y <= cy
	}
}

// walk holds a direction until the learner reaches the tile centre, then releases it.
func (r *learnerRun) walk(direction string, x, y int) {
	r.t.Helper()
	r.order++
	r.send("game.input", map[string]any{"sequence": r.order, "direction": direction, "moving": true})
	for range 200 {
		r.tick(game.Step)
		if p := r.self(); passed(p, direction, x, y) {
			r.order++
			r.send("game.input", map[string]any{"sequence": r.order, "direction": direction, "moving": false})
			r.tick(300 * time.Millisecond) // Settle onto the tile centre.
			return
		}
	}
	p := r.self()
	r.t.Fatalf("could not walk %s to %d,%d; stuck at %.2f,%.2f during %s", direction, x, y, p.X, p.Y, r.step().ID)
}

func (r *learnerRun) expect(id string) {
	r.t.Helper()
	for range 100 {
		if s := r.step(); s.ID == id && !s.Done {
			return
		}
		r.tick(game.Step)
	}
	r.t.Fatalf("expected step %s, still on %+v", id, r.step())
}

func TestTutorialPlaysThroughEveryLesson(t *testing.T) {
	r := &learnerRun{t: t, m: New(), peer: &fakePeer{}, now: time.UnixMilli(1_000_000)}
	r.send("tutorial.start", map[string]string{"skinId": "blue"})
	started := r.peer.last("tutorial.stage").(game.Started)
	if started.Mode != "tutorial" || started.MapID != "starlight" || started.Clock != nil {
		t.Fatalf("first stage: mode %s map %s clock %v", started.Mode, started.MapID, started.Clock)
	}
	if !r.m.Active(r.peer) || r.step().ID != "welcome" || r.step().Total != len(Steps) {
		t.Fatalf("tutorial did not open on the welcome step: %+v", r.step())
	}
	// Continue cannot skip an interactive step.
	r.send("tutorial.next", map[string]any{})
	r.expect("move")
	r.send("tutorial.next", map[string]any{})
	if r.step().ID != "move" {
		t.Fatal("continue skipped an interactive step")
	}
	r.walk("right", 4, 1)
	if !r.step().Done {
		t.Fatal("reaching the target did not finish the move step")
	}

	r.expect("bomb")
	r.send("game.bomb", map[string]any{})
	r.walk("left", 3, 1)
	r.walk("down", 3, 2)
	r.tick(3 * time.Second)
	r.expect("rules")
	if self := r.self(); self.Eliminated || self.Lives != 3 {
		t.Fatalf("hiding from the blast still cost lives: %+v", self)
	}

	r.send("tutorial.next", map[string]any{})
	r.expect("powerups")
	if goal := r.step().Goal; goal != 8 {
		t.Fatalf("expected 8 power-ups to collect, got %d", goal)
	}
	r.walk("right", 13, 1)
	if r.step().Progress != 5 {
		t.Fatalf("row one holds five power-ups, progress %d", r.step().Progress)
	}
	r.walk("down", 13, 7)
	r.expect("detonate")
	self := r.self()
	if !self.Detonator || !self.BombPush || !self.BombPass || !self.BlockPass || self.Lives != 4 || self.BombCapacity != 2 {
		t.Fatalf("power-ups were not applied: %+v", self)
	}
	r.send("game.bomb", map[string]any{})
	r.walk("up", 13, 5)
	r.send("game.detonate", map[string]any{})
	r.tick(game.Step)
	r.expect("sudden-intro")

	r.send("tutorial.next", map[string]any{})
	r.expect("sudden")
	if clock := r.peer.last("tutorial.clock").(map[string]any); clock["clock"] == nil {
		t.Fatal("sudden death demo sent no clock")
	}
	for range 400 {
		if r.step().Done {
			break
		}
		r.tick(game.Step)
	}
	if self := r.self(); !r.step().Done || self.Eliminated || self.X != 7.5 || self.Y != 6.5 {
		t.Fatalf("the learner in the centre should ride out the demo: done %v %+v", r.step().Done, self)
	}
	r.m.mu.Lock()
	closed := len(r.m.sessions[r.peer].game.Snapshot().ClosedCells)
	r.m.mu.Unlock()
	if closed < 30 {
		t.Fatalf("the outer ring should close, only %d walls landed", closed)
	}
	if clock := r.peer.last("tutorial.clock").(map[string]any); clock["clock"] != nil {
		t.Fatal("the demo clock was not cleared")
	}
	r.expect("victory")

	// The dummy waits at 7,5; a bomb from 7,4 reaches it.
	r.walk("right", 3, 1)
	r.walk("down", 3, 3)
	r.walk("right", 7, 3)
	r.walk("down", 7, 4)
	r.send("game.bomb", map[string]any{})
	r.walk("up", 7, 3)
	r.walk("left", 6, 3)
	r.tick(3 * time.Second)
	r.expect("complete")

	r.send("tutorial.leave", map[string]any{})
	if r.m.Active(r.peer) || r.peer.last("tutorial.left") == nil {
		t.Fatal("leaving did not end the session")
	}
}

func TestTrainingNeverEliminatesTheLearner(t *testing.T) {
	r := &learnerRun{t: t, m: New(), peer: &fakePeer{}, now: time.UnixMilli(1_000_000)}
	r.send("tutorial.start", map[string]string{"skinId": "not-a-skin"})
	if skin := r.peer.last("tutorial.stage").(game.Started).Players[0].SkinID; skin != "red" {
		t.Fatalf("invalid skin should fall back to red, got %s", skin)
	}
	r.send("tutorial.next", map[string]any{})
	for range 4 { // More hits than lives.
		r.send("game.bomb", map[string]any{})
		r.tick(3 * time.Second)
	}
	if self := r.self(); self.Eliminated || self.Lives < 1 {
		t.Fatalf("the learner was knocked out: %+v", self)
	}
	if r.m.sessions[r.peer].game.Result() != nil {
		t.Fatal("the lesson ended")
	}
}

func TestOnlyTutorialSessionsOwnGameCommands(t *testing.T) {
	m, peer := New(), &fakePeer{}
	if m.Owns(peer, "game.input") || !m.Owns(peer, "tutorial.start") || m.Owns(peer, "session.join") {
		t.Fatal("ownership before starting")
	}
	m.Handle(peer, "tutorial.start", json.RawMessage(`{}`), time.Now())
	if !m.Owns(peer, "game.bomb") {
		t.Fatal("tutorial should own its learner's commands")
	}
	m.End(peer)
	if m.Active(peer) || m.Owns(peer, "game.bomb") {
		t.Fatal("ended session still owns commands")
	}
}

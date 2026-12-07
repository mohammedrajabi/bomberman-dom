package lobby

import (
	"encoding/json"
	"os"
	"testing"
	"time"

	"bomberman-dom/backend/internal/game"
)

// Most protocol tests act on the first tick of a match; only this file covers
// the opening 3-2-1.
func TestMain(m *testing.M) {
	StartCountIn = 0
	os.Exit(m.Run())
}

func withCountIn(t *testing.T) {
	t.Helper()
	StartCountIn = 3 * time.Second
	t.Cleanup(func() { StartCountIn = 0 })
}

func TestCountInFreezesPlayUntilGo(t *testing.T) {
	withCountIn(t)
	m, peers, created := activeLobby(t)
	var started game.Started
	_ = json.Unmarshal(peers[0].last(t, "game.started"), &started)
	goAt := created.Add(StartCountIn)
	if started.StartedAt != goAt.UnixMilli() || started.ServerTime != created.UnixMilli() {
		t.Fatalf("start %d at server time %d, want %d at %d", started.StartedAt, started.ServerTime, goAt.UnixMilli(), created.UnixMilli())
	}
	if started.Clock == nil || started.Clock.EndsAt != goAt.Add(game.MatchDuration).UnixMilli() {
		t.Fatal("match clock must start when play does")
	}

	during := created.Add(time.Second)
	command(m, peers[0], "game.input", map[string]any{"sequence": 1, "direction": "right", "moving": true}, during)
	checkCode(t, peers[0], "server.error", "match_starting")
	command(m, peers[0], "game.bomb", map[string]any{}, during)
	checkCode(t, peers[0], "server.error", "match_starting")
	m.Tick(goAt.Add(-time.Millisecond))
	if m.game.Snapshot().Tick != 0 || len(m.game.Snapshot().Bombs) != 0 {
		t.Fatal("the match simulated during the count-in")
	}

	// A reconnect mid-countdown sees the current server time, not the creation time.
	var credentials map[string]string
	_ = json.Unmarshal(peers[1].last(t, "session.accepted"), &credentials)
	replacement := &testPeer{}
	command(m, replacement, "session.resume", credentials, during.Add(500*time.Millisecond))
	var resumed game.Started
	_ = json.Unmarshal(replacement.last(t, "game.started"), &resumed)
	if left := resumed.StartedAt - resumed.ServerTime; left <= 0 || left > 2000 {
		t.Fatalf("resumed client would show %dms of countdown", left)
	}

	command(m, peers[0], "game.input", map[string]any{"sequence": 2, "direction": "right", "moving": true}, goAt)
	m.Tick(goAt.Add(game.Step))
	snapshot := m.game.Snapshot()
	if snapshot.Tick != 1 || snapshot.Players[0].X <= 1.5 {
		t.Fatalf("play did not begin at go: tick %d x %.3f", snapshot.Tick, snapshot.Players[0].X)
	}
}

func TestCountInAppliesToAIMatches(t *testing.T) {
	withCountIn(t)
	m := New()
	p := join(m, 0, epoch)
	command(m, p, "lobby.mode_select", map[string]string{"mode": "solo", "difficulty": "hard"}, epoch)
	command(m, p, "lobby.start_solo", map[string]any{}, epoch)
	created := epoch.Add(CountdownPeriod)
	m.Tick(created)
	if m.game == nil {
		t.Fatal("solo match did not start")
	}
	m.Tick(created.Add(StartCountIn - game.Step))
	bot := m.game.Snapshot().Players[1]
	if !bot.AI || bot.X != game.Spawns[1].X || bot.Y != game.Spawns[1].Y || m.game.Snapshot().Tick != 0 {
		t.Fatal("the bot acted during the count-in")
	}
}

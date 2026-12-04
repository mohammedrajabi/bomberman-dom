package lobby

import (
	"testing"
	"time"
)

func TestSoloLobbyLifecycle(t *testing.T) {
	m := New()
	a := join(m, 0, epoch)
	b := join(m, 1, epoch)
	cfg := map[string]any{"mode": "solo", "difficulty": "hard"}
	command(m, b, "lobby.mode_select", cfg, epoch)
	checkCode(t, b, "server.error", "not_leader")
	command(m, a, "lobby.mode_select", cfg, epoch)
	command(m, a, "lobby.start_solo", map[string]any{}, epoch)
	checkCode(t, a, "server.error", "invalid_roster")
	if len(m.players) != 2 || !m.countdown.IsZero() {
		t.Fatal("invalid roster started or removed")
	}
	command(m, b, "session.leave", map[string]any{}, epoch)
	command(m, a, "lobby.start_solo", map[string]any{}, epoch)
	if m.countdown != epoch.Add(CountdownPeriod) {
		t.Fatal("solo deadline")
	}
	m.Tick(epoch.Add(CountdownPeriod))
	s := m.game.Started()
	if len(m.players) != 1 || len(s.Players) != 2 || s.Difficulty != "hard" || s.Mode != "solo" || s.Players[0].ID == s.Players[1].ID || !s.Players[1].AI || s.Players[1].Team != "ai" {
		t.Fatal(s)
	}
	token := m.players[0].token
	m.Disconnect(a, epoch.Add(11*time.Second))
	next := &testPeer{}
	command(m, next, "session.resume", map[string]any{"token": token}, epoch.Add(12*time.Second))
	if m.game.Started().ID != s.ID || !m.game.Started().Players[1].AI {
		t.Fatal("resume lost bot")
	}
}
func TestCoopCounts(t *testing.T) {
	for _, n := range []int{1, 2, 3, 4} {
		m := New()
		a := join(m, 0, epoch)
		command(m, a, "lobby.mode_select", map[string]any{"mode": "coop", "difficulty": "easy"}, epoch)
		for i := 1; i < n; i++ {
			join(m, i, epoch)
		}
		m.Tick(epoch.Add(WaitPeriod))
		m.Tick(epoch.Add(WaitPeriod + CountdownPeriod))
		if (m.game != nil) != (n == 2 || n == 3) || len(m.players) != n {
			t.Fatal("invalid start", n)
		}
		if m.game != nil && len(m.game.Started().Players) != n+1 {
			t.Fatal("missing opponent")
		}
	}
}
func TestModeValidationAndCountdownCancellation(t *testing.T) {
	m := New()
	a := join(m, 0, epoch)
	for _, cfg := range []map[string]any{{"mode": "team", "difficulty": "easy"}, {"mode": "coop", "difficulty": "impossible"}} {
		command(m, a, "lobby.mode_select", cfg, epoch)
		checkCode(t, a, "server.error", "invalid_mode")
	}
	command(m, a, "lobby.mode_select", map[string]any{"mode": "solo", "difficulty": "normal"}, epoch)
	command(m, a, "lobby.start_solo", map[string]any{}, epoch)
	join(m, 1, epoch.Add(time.Second))
	if !m.countdown.IsZero() {
		t.Fatal("invalid solo countdown survived join")
	}
	m.Tick(epoch.Add(CountdownPeriod))
	if m.match != nil || len(m.players) != 2 {
		t.Fatal("invalid solo start")
	}
}

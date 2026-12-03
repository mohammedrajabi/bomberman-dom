package lobby

import (
	"encoding/json"
	"reflect"
	"testing"
	"time"

	"bomberman-dom/backend/internal/game"
)

func quickCombat(m *Manager) {
	m.game.Config.Fuse = game.Step
	m.game.Config.FlameDuration = game.Step
	m.game.Config.Invincibility = game.Step
}

func selfEliminate(t *testing.T, m *Manager, p *testPeer, now time.Time) time.Time {
	t.Helper()
	for range 3 {
		command(m, p, "game.bomb", map[string]any{}, now)
		m.Tick(now.Add(game.Step))
		now = now.Add(200 * time.Millisecond)
		m.Tick(now)
	}
	return now
}

func TestCombatProtocolSpectatorAndCurrentStateResume(t *testing.T) {
	m, peers, started := activeLobby(t)
	outsider := &testPeer{}
	command(m, outsider, "game.bomb", map[string]any{}, started)
	checkCode(t, outsider, "server.error", "not_registered")
	command(m, peers[0], "game.bomb", map[string]string{"matchId": "wrong"}, started)
	checkCode(t, peers[0], "server.error", "wrong_match")
	command(m, peers[0], "game.bomb", map[string]any{"x": 999, "ownerId": "forged"}, started)
	var snapshot game.Snapshot
	_ = json.Unmarshal(peers[1].last(t, "game.snapshot"), &snapshot)
	if len(snapshot.Bombs) != 1 || snapshot.Bombs[0].X != 1 || snapshot.Bombs[0].OwnerID != snapshot.Players[0].ID {
		t.Fatal("bomb identity or position trusted client")
	}
	var credentials map[string]string
	_ = json.Unmarshal(peers[0].last(t, "session.accepted"), &credentials)
	replacement := &testPeer{}
	command(m, replacement, "session.resume", credentials, started.Add(100*time.Millisecond))
	var restored game.Started
	_ = json.Unmarshal(replacement.last(t, "game.started"), &restored)
	if len(restored.Bombs) != 1 || restored.Bombs[0].ID != snapshot.Bombs[0].ID {
		t.Fatal("bomb lost during resume")
	}
	peers[0] = replacement
	// Three natural self-hits eliminate player 0 while the other three continue.
	m.Tick(started.Add(2 * time.Second))
	quickCombat(m)
	now := started.Add(4 * time.Second)
	m.Tick(now)
	for range 2 {
		command(m, replacement, "game.bomb", map[string]any{}, now)
		m.Tick(now.Add(game.Step))
		now = now.Add(2 * time.Second)
		m.Tick(now)
	}
	if p := m.game.Snapshot().Players[0]; !p.Eliminated || p.Lives != 0 {
		t.Fatal("spectator state missing")
	}
	command(m, replacement, "game.bomb", map[string]any{}, now)
	checkCode(t, replacement, "server.error", "spectator")
	command(m, replacement, "game.input", map[string]any{"sequence": 1, "direction": "right", "moving": true}, now)
	checkCode(t, replacement, "server.error", "spectator")
	command(m, replacement, "chat.send", map[string]string{"text": "Still watching"}, now)
	peers[1].last(t, "chat.message")
	m.Tick(now.Add(game.Step))
	replacement.last(t, "game.snapshot")
	command(m, &testPeer{}, "session.resume", credentials, now.Add(100*time.Millisecond))
}

func TestWinnerResultsAndCoordinatedReturn(t *testing.T) {
	m, peers, started := activeLobby(t)
	quickCombat(m)
	oldID := m.game.ID
	identities := stateOf(m, started).Players
	now := started
	for i := 0; i < 3; i++ {
		now = selfEliminate(t, m, peers[i], now)
	}
	result := m.game.Result()
	if result == nil || result.Draw || result.WinnerID != identities[3].ID {
		t.Fatalf("winner missing %+v", result)
	}
	for _, p := range peers {
		var other game.Result
		_ = json.Unmarshal(p.last(t, "game.ended"), &other)
		if !reflect.DeepEqual(result, &other) {
			t.Fatal("results differ")
		}
	}
	for _, p := range peers {
		p.mu.Lock()
		count := 0
		for _, event := range p.events {
			if event.event == "game.ended" {
				count++
			}
		}
		p.mu.Unlock()
		if count != 1 {
			t.Fatal("duplicate end announcement")
		}
	}
	command(m, peers[3], "game.bomb", map[string]any{}, now)
	checkCode(t, peers[3], "server.error", "match_ended")
	command(m, peers[0], "game.return_to_lobby", map[string]string{"matchId": oldID}, now)
	state := stateOf(m, now)
	if state.Status != "ended" || len(state.ReturnedPlayerIDs) != 1 {
		t.Fatal("first return prematurely reset match")
	}
	for i := 1; i < 4; i++ {
		command(m, peers[i], "game.return_to_lobby", map[string]string{"matchId": oldID}, now)
	}
	state = stateOf(m, now)
	if state.Status != "countdown" || m.game != nil || state.Result != nil || !reflect.DeepEqual(identities, state.Players) || state.LeaderID != identities[0].ID {
		t.Fatalf("lobby identity/reset incorrect %+v", state)
	}
	deadline := time.UnixMilli(state.CountdownDeadline)
	m.Tick(deadline)
	if m.game == nil || m.game.ID == oldID {
		t.Fatal("new match did not start exactly once")
	}
	fresh := m.game.Snapshot()
	if len(fresh.Bombs) != 0 || len(fresh.Flames) != 0 || fresh.MapRevision != 0 {
		t.Fatal("old entities leaked into next match")
	}
	for _, p := range fresh.Players {
		if p.Lives != 3 || p.Eliminated || p.Stats.BombsPlaced != 0 {
			t.Fatal("player combat state not reset")
		}
	}
	command(m, peers[0], "game.return_to_lobby", map[string]string{"matchId": oldID}, deadline)
	checkCode(t, peers[0], "server.error", "wrong_match")
}

func TestSimultaneousDrawAndDisconnectedVotingDeadline(t *testing.T) {
	m, peers, started := activeLobby(t)
	quickCombat(m)
	now := started
	for range 3 {
		for _, p := range peers {
			command(m, p, "game.bomb", map[string]any{}, now)
		}
		m.Tick(now.Add(game.Step))
		now = now.Add(200 * time.Millisecond)
		m.Tick(now)
	}
	if result := m.game.Result(); result == nil || !result.Draw || result.WinnerID != "" {
		t.Fatal("simultaneous elimination did not draw")
	}
	id := m.game.ID
	for _, p := range peers[:3] {
		command(m, p, "game.return_to_lobby", map[string]string{"matchId": id}, now)
	}
	m.Disconnect(peers[3], now)
	deadline := m.rematchDeadline
	m.Tick(deadline.Add(-time.Millisecond))
	if m.game == nil {
		t.Fatal("voting ended before the deadline")
	}
	m.Tick(deadline)
	if m.game != nil || stateOf(m, deadline).Status != "countdown" || len(m.players) != 3 {
		t.Fatal("disconnected member blocked the rematch")
	}
	var credentials map[string]string
	_ = json.Unmarshal(peers[0].last(t, "session.accepted"), &credentials)
	command(m, &testPeer{}, "session.resume", credentials, deadline.Add(time.Second))
}

func TestReturningRequiresCompletedCurrentMatch(t *testing.T) {
	m, peers, started := activeLobby(t)
	command(m, peers[0], "game.return_to_lobby", map[string]string{"matchId": m.game.ID}, started)
	checkCode(t, peers[0], "server.error", "match_not_ended")
	quickCombat(m)
	now := started
	for i := 0; i < 3; i++ {
		now = selfEliminate(t, m, peers[i], now)
	}
	command(m, peers[0], "game.return_to_lobby", map[string]any{}, now)
	checkCode(t, peers[0], "server.error", "invalid_payload")
}

func TestForfeitsResolveTogetherOnNextSimulationStep(t *testing.T) {
	m, peers, started := activeLobby(t)
	quickCombat(m)
	now := selfEliminate(t, m, peers[0], started)
	for _, p := range peers[1:] {
		command(m, p, "session.leave", map[string]any{}, now)
	}
	if m.game.Result() != nil {
		t.Fatal("commands inside one step announced an early winner")
	}
	m.Tick(now.Add(game.Step))
	if result := m.game.Result(); result == nil || !result.Draw {
		t.Fatal("simultaneous forfeits did not resolve as a draw")
	}
}

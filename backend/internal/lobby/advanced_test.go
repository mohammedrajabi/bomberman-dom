package lobby

import (
	"bomberman-dom/backend/internal/game"
	"encoding/json"
	"testing"
	"time"
)

func advancedPickupLobby(t *testing.T, kind string) (*Manager, []*testPeer, time.Time) {
	t.Helper()
	m, peers, start := activeLobby(t)
	roster := []game.Identity{}
	for _, p := range m.game.Started().Players {
		roster = append(roster, p.Identity)
	}
	cfg := game.DefaultConfig()
	cfg.Fuse, cfg.FlameDuration = game.Step, game.Step
	cfg.Powerups.DropChance = 1
	cfg.Powerups.Weights = []game.DropWeight{{Type: kind, Weight: 1}}
	m.game = game.NewWithConfig(m.match.ID, "classic", roster, start, 4, cfg)
	for i, tile := range m.game.Arena.Tiles {
		if tile == game.Block {
			m.game.Arena.Tiles[i] = game.Empty
		}
	}
	m.game.Arena.Tiles[game.Columns+2] = game.Block
	command(m, peers[0], "game.bomb", map[string]any{}, start)
	m.Tick(start.Add(game.Step))
	command(m, peers[0], "game.input", map[string]any{"sequence": 1, "direction": "left", "moving": true}, start.Add(game.Step))
	for n := 2; n <= 6; n++ {
		m.Tick(start.Add(time.Duration(n) * game.Step))
	}
	return m, peers, start.Add(6 * game.Step)
}
func TestDetonateProtocolAuthorityAndResume(t *testing.T) {
	m, peers, now := advancedPickupLobby(t, "detonator")
	if !m.game.Started().Players[0].Detonator {
		t.Fatal("missing ability")
	}
	command(m, peers[1], "game.detonate", map[string]any{"detonator": true, "playerId": m.players[0].ID}, now)
	checkCode(t, peers[1], "server.error", "no_detonator")
	command(m, peers[0], "game.bomb", map[string]any{}, now)
	var credentials map[string]string
	json.Unmarshal(peers[0].last(t, "session.accepted"), &credentials)
	resumed := &testPeer{}
	command(m, resumed, "session.resume", credentials, now.Add(time.Millisecond))
	var restored game.Started
	json.Unmarshal(resumed.last(t, "game.started"), &restored)
	if !restored.Players[0].Detonator || len(restored.Bombs) != 1 || !restored.Bombs[0].Manual ||
		restored.Bombs[0].ExplodeAt != now.Add(15*time.Second).UnixMilli() {
		t.Fatal("resume lost remote bomb")
	}
	command(m, resumed, "game.detonate", map[string]any{"matchId": "stale"}, now.Add(2*time.Millisecond))
	checkCode(t, resumed, "server.error", "wrong_match")
	command(m, resumed, "game.detonate", map[string]any{}, now.Add(3*time.Millisecond))
	m.Tick(now.Add(game.Step))
	for _, peer := range []*testPeer{resumed, peers[1], peers[2], peers[3]} {
		var snapshot game.Snapshot
		json.Unmarshal(peer.last(t, "game.snapshot"), &snapshot)
		if len(snapshot.Bombs) != 0 || len(snapshot.Flames) != 1 {
			t.Fatal("unsynchronized detonation")
		}
	}
}
func TestLifeGainDoesNotDropAnInFlightInputRelease(t *testing.T) {
	m, peers, now := advancedPickupLobby(t, "extra-life")
	p := m.game.Started().Players[0]
	if p.Lives != 3 || p.LifeSequence != 1 {
		t.Fatal("expected damage then life pickup", p)
	}
	command(m, peers[0], "game.input", map[string]any{"sequence": 2, "lives": 2, "lifeSequence": 1, "direction": "right", "moving": true}, now)
	command(m, peers[0], "game.input", map[string]any{"sequence": 3, "lives": 2, "lifeSequence": 1, "direction": "right", "moving": false}, now.Add(10*time.Millisecond))
	command(m, peers[0], "game.input", map[string]any{"sequence": 99, "lives": 3, "lifeSequence": 0, "direction": "right", "moving": true}, now.Add(11*time.Millisecond))
	m.Tick(now.Add(game.Step))
	p = m.game.Started().Players[0]
	if p.Sequence != 3 || p.ProcessedSequence != 3 || p.Moving || p.Held {
		t.Fatal("release lost or stale life accepted", p)
	}
}

func TestAdvancedAbilityClearsOnRealRematch(t *testing.T) {
	m, peers, now := advancedPickupLobby(t, "detonator")
	quickCombat(m)
	for i := 1; i < 4; i++ {
		now = selfEliminate(t, m, peers[i], now)
	}
	if m.game.Result() == nil || !m.game.Started().Players[0].Detonator {
		t.Fatal("missing upgraded result")
	}
	oldID := m.game.ID
	for _, peer := range peers {
		vote(m, peer, oldID, true, now)
	}
	m.Tick(m.countdown)
	for _, p := range m.game.Started().Players {
		if p.Abilities != (game.Abilities{}) || p.Lives != 3 || p.LifeSequence != 0 {
			t.Fatal("ability or life epoch survived rematch", p)
		}
	}
}

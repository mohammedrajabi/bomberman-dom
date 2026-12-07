package lobby

import (
	"encoding/json"
	"reflect"
	"testing"
	"time"

	"bomberman-dom/backend/internal/game"
)

func TestFourPlayerDropPickupAndResume(t *testing.T) {
	m, peers, start := activeLobby(t)
	previous := m.game.Started()
	roster := []game.Identity{}
	for _, p := range previous.Players {
		roster = append(roster, p.Identity)
	}
	cfg := game.DefaultConfig()
	cfg.Fuse = game.Step
	cfg.FlameDuration = game.Step
	cfg.Powerups.DropChance = 1
	m.game = game.NewWithConfig(previous.ID, "starlight", roster, start, 4, cfg)
	for i := range m.game.Arena.Tiles {
		if m.game.Arena.Tiles[i] == game.Block {
			m.game.Arena.Tiles[i] = game.Empty
		}
	}
	m.game.Arena.Tiles[game.Columns+2] = game.Block
	command(m, peers[0], "game.bomb", map[string]any{}, start)
	m.Tick(start.Add(game.Step))
	readAll := func() game.Snapshot {
		var first game.Snapshot
		for i, p := range peers {
			var s game.Snapshot
			if err := json.Unmarshal(p.last(t, "game.snapshot"), &s); err != nil {
				t.Fatal(err)
			}
			if i == 0 {
				first = s
			} else if !reflect.DeepEqual(s, first) {
				t.Fatal("clients diverged")
			}
		}
		return first
	}
	drop := readAll()
	if len(drop.Powerups) != 1 {
		t.Fatal(drop.Powerups)
	}
	if drop.Players[0].X != 3.5 || drop.Players[0].Y != 1.5 || drop.Players[0].Lives != 2 {
		t.Fatal("unexpected synchronized fallback spawn", drop.Players[0])
	}
	command(m, peers[0], "game.input", map[string]any{"sequence": 9, "lives": 3, "moving": true, "direction": "right"}, start.Add(game.Step))
	command(m, peers[0], "game.input", map[string]any{"sequence": 1, "lives": 2, "moving": true, "direction": "left"}, start.Add(game.Step))
	for n := 2; n <= 6; n++ {
		m.Tick(start.Add(time.Duration(n) * game.Step))
	}
	collected := readAll()
	p := collected.Players[0]
	if len(collected.Powerups) != 0 || (p.Speed == 3 && p.FlameRange == 2 && p.BombCapacity == 1) {
		t.Fatal("pickup missing")
	}
	var credentials map[string]string
	json.Unmarshal(peers[0].last(t, "session.accepted"), &credentials)
	resumed := &testPeer{}
	command(m, resumed, "session.resume", credentials, start.Add(6*game.Step))
	var restored game.Started
	if err := json.Unmarshal(resumed.last(t, "game.started"), &restored); err != nil {
		t.Fatal(err)
	}
	r := restored.Players[0]
	if len(restored.Powerups) != 0 || r.Speed != p.Speed || r.BombCapacity != p.BombCapacity || r.FlameRange != p.FlameRange {
		t.Fatal("resume lost upgrade")
	}
}

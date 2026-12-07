package httpserver

import (
	"bytes"
	"encoding/json"
	"os"
	"os/exec"
	"testing"
	"time"

	"bomberman-dom/backend/internal/game"
)

// The opt-in browser run uses the production handler on a private loopback port.
func TestDesktopMultiplayer(t *testing.T) {
	if os.Getenv("ARENA_BROWSER_TEST") != "1" {
		t.Skip("set ARENA_BROWSER_TEST=1 to run Chrome multiplayer verification")
	}
	server, _ := foundation(t)
	cmd := exec.Command("node", "../../../tests/browser/multiplayer.mjs", server.URL)
	cmd.Stdin = bytes.NewReader(pickupReplay(t))
	cmd.Stdout, cmd.Stderr = os.Stdout, os.Stderr
	if err := cmd.Run(); err != nil {
		t.Fatal(err)
	}
}

// Exercise the rare drop deterministically after the live, randomly seeded rounds.
// Serialize each step immediately since Started includes the simulation's tile slice.
func pickupReplay(t *testing.T) []byte {
	now := time.Unix(100, 0)
	cfg := game.DefaultConfig()
	cfg.Fuse, cfg.FlameDuration, cfg.Powerups.DropChance = game.Step, game.Step, 1
	roster := []game.Identity{
		{ID: "red", SkinID: "red", Nickname: "Ember", Connected: true},
		{ID: "blue", SkinID: "blue", Nickname: "Cobalt", Connected: true},
	}
	g := game.NewWithConfig("pickup", "starlight", roster, now, 4, cfg)
	for i, tile := range g.Arena.Tiles {
		if tile == game.Block {
			g.Arena.Tiles[i] = game.Empty
		}
	}
	g.Arena.Tiles[game.Columns+2] = game.Block
	var frames bytes.Buffer
	write := func(value any) {
		if err := json.NewEncoder(&frames).Encode(value); err != nil {
			t.Fatal(err)
		}
	}
	write(g.Started())
	if code, msg := g.PlaceBomb("red", now); code != "" {
		t.Fatal(msg)
	}
	g.Advance(now.Add(game.Step))
	write(g.Snapshot())
	if code, msg := g.Input("red", game.Input{Sequence: 1, Direction: "left", Moving: true}, now.Add(game.Step)); code != "" {
		t.Fatal(msg)
	}
	for i := 2; i <= 6; i++ {
		g.Advance(now.Add(time.Duration(i) * game.Step))
	}
	write(g.Snapshot())
	return frames.Bytes()
}

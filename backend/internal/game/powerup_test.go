package game

import (
	"math/rand"
	"testing"
	"time"
)

func TestDropWave(t *testing.T) {
	// Two blasts reach the same block. Across seeds, compare with a reference
	// draw to check the 30% cutoff and weighted selection, including misses.
	seen := map[string]bool{}
	for seed := int64(0); seed < 100; seed++ {
		g := openGame()
		g.dropRNG = rand.New(rand.NewSource(seed))
		reference := rand.New(rand.NewSource(seed))
		g.Config.Fuse = Step
		g.players[0].X, g.players[0].Y = 3.5, 5.5
		g.players[1].X, g.players[1].Y = 5.5, 3.5
		cell := Cell{5, 5}
		g.Arena.Tiles[5*Columns+5] = Block
		g.Arena.Tiles[4*Columns+3] = Wall
		place(t, g, "0", epoch)
		place(t, g, "1", epoch)
		ticks(g, 1)
		if reference.Float64() >= .3 {
			if len(g.items) != 0 {
				t.Fatal("unexpected drop")
			}
			continue
		}
		draw := reference.Intn(100)
		kind := ""
		for _, entry := range defaultPowerups().Weights {
			draw -= entry.Weight
			if draw < 0 {
				kind = entry.Type
				break
			}
		}
		if len(g.items) != 1 || g.items[0].Type != kind || g.items[0].Cell != cell {
			t.Fatal(seed, g.items)
		}
		seen[kind] = true
		p := g.players[0]
		p.X, p.Y = 5.5, 5.5
		ticks(g, 7)
		if len(g.items) != 1 {
			t.Fatal("collected before flame expiry")
		}
		ticks(g, 1)
		if len(g.items) != 0 {
			t.Fatal("active item not collected")
		}
		count := map[string]int{}
		for _, e := range g.TakeEvents() {
			count[e.Event]++
		}
		if count["powerup.spawned"] != 1 || count["powerup.collected"] != 1 || count["powerup.destroyed"] != 0 {
			t.Fatal(count)
		}
	}
	if !seen["bomb"] || !seen["flame"] || !seen["speed"] {
		t.Fatal(seen)
	}
}

func TestItemContentionAndLifecycle(t *testing.T) {
	g := openGame()
	a, b := g.players[0], g.players[1]
	item := Powerup{ID: "speed", Type: "speed", Cell: Cell{3, 3}}
	g.items = []Powerup{item}
	a.X, a.Y = 2.999, 3.5
	b.X, b.Y = 3.5, 3.5
	b.Eliminated = true
	g.collectItems(epoch)
	if len(g.items) != 1 {
		t.Fatal("spectator or adjacent tile collected")
	}
	b.Eliminated = false
	a.X = 3
	ticks(g, 1)
	if a.Speed != 3.5 || b.Speed != 3 || len(g.items) != 0 {
		t.Fatal("boundary/tie resolution")
	}
	g.items = []Powerup{item}
	g.SetConnection(a.ID, false, false)
	b.X = 8
	ticks(g, 1)
	if len(g.items) != 1 {
		t.Fatal("disconnected player collected")
	}
	g.SetConnection(a.ID, true, false)
	restored := g.Started()
	if len(restored.Powerups) != 1 || restored.Players[0].Speed != 3.5 {
		t.Fatal("resume lost stats/items")
	}
	b.Eliminated = true
	ticks(g, 1)
	ticks(g, 2)
	if a.Speed != 3.5 || len(g.items) != 0 || g.result == nil {
		t.Fatal("terminal tick collected")
	}
	fresh := openGame().Started()
	if len(fresh.Powerups) != 0 || fresh.Players[0].Speed != 3 || fresh.Players[0].BombCapacity != 1 || fresh.Players[0].FlameRange != 2 {
		t.Fatal("fresh match retained upgrades")
	}
}

func TestUpgradeEffectsAndLimits(t *testing.T) {
	g := openGame()
	p := g.players[0]
	place(t, g, p.ID, epoch)
	p.X = 2.5
	if code, _ := g.PlaceBomb(p.ID, epoch.Add(time.Second)); code != "bomb_capacity" {
		t.Fatal(code)
	}
	for _, kind := range []string{"bomb", "flame", "speed"} {
		g.items = []Powerup{{Type: kind, Cell: Cell{2, 1}}}
		g.collectItems(epoch)
	}
	if p.BombCapacity != 2 || p.FlameRange != 3 || p.Speed != 3.5 {
		t.Fatal(p)
	}
	place(t, g, p.ID, epoch.Add(2*time.Second))
	if g.bombs[0].Range != 2 || g.bombs[1].Range != 3 {
		t.Fatal("placed bomb range changed")
	}
	for range 10 {
		for _, kind := range []string{"bomb", "flame", "speed"} {
			g.items = []Powerup{{Type: kind, Cell: Cell{2, 1}}}
			g.collectItems(epoch)
		}
	}
	if p.BombCapacity != 5 || p.FlameRange != 6 || p.Speed != 5 {
		t.Fatal(p)
	}
	g.Arena.Tiles[Columns+4] = Block
	input(t, g, 1, "right", true)
	ticks(g, 1)
	near(t, p.X, 2.75)
	ticks(g, 10)
	near(t, p.X, 3.5)
}

func TestExistingItemsBurnOnceInChain(t *testing.T) {
	g := openGame()
	g.Config.Fuse = Step
	g.players[0].X, g.players[0].Y = 3.5, 3.5
	g.players[1].X, g.players[1].Y = 5.5, 3.5
	place(t, g, "0", epoch)
	place(t, g, "1", epoch.Add(time.Second))
	g.items = []Powerup{{ID: "burn", Type: "bomb", Cell: Cell{4, 3}}, {ID: "safe", Type: "speed", Cell: Cell{6, 5}}}
	ticks(g, 1)
	if len(g.bombs) != 0 || len(g.items) != 1 || g.items[0].ID != "safe" {
		t.Fatal("chain item resolution")
	}
	count := 0
	for _, event := range g.TakeEvents() {
		if event.Event == "powerup.destroyed" {
			count++
		}
	}
	if count != 1 {
		t.Fatal(count)
	}
}

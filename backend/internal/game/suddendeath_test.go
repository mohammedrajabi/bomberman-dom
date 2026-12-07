package game

import (
	"testing"
	"time"
)

// jump moves the simulation clock to at without simulating the skipped time.
func jump(g *Game, at time.Time) {
	g.lastStep = at.Add(-Step)
	g.Advance(at)
}

func TestSuddenDeathSchedule(t *testing.T) {
	g := New("match", "starlight", roster(2), epoch, 1)
	clock := g.Started().Clock
	if clock == nil || clock.EndsAt != epoch.Add(150*time.Second).UnixMilli() || clock.SuddenDeathAt != epoch.Add(90*time.Second).UnixMilli() {
		t.Fatalf("clock %+v", clock)
	}
	seen := map[Cell]bool{}
	last := int64(0)
	for i, c := range clock.Closing {
		if seen[c.Cell] || c.X%2 == 0 && c.Y%2 == 0 || c.X < 1 || c.Y < 1 || c.X > Columns-2 || c.Y > Rows-2 {
			t.Fatalf("closing %d invalid: %+v", i, c)
		}
		if c.At < clock.SuddenDeathAt+suddenGrace.Milliseconds() || c.At >= clock.EndsAt-showdown.Milliseconds() || c.At < last {
			t.Fatalf("closing %d out of order: %+v", i, c)
		}
		seen[c.Cell], last = true, c.At
	}
	// Spiral: starts at the outer top-left corner and walks clockwise.
	if clock.Closing[0].Cell != (Cell{1, 1}) || clock.Closing[1].Cell != (Cell{2, 1}) {
		t.Fatalf("spiral start %+v", clock.Closing[:2])
	}
	// The 5x3 center stays open for the showdown.
	for y := 5; y <= 7; y++ {
		for x := 5; x <= 9; x++ {
			if seen[Cell{x, y}] {
				t.Fatalf("center tile %d,%d closes", x, y)
			}
		}
	}
	if len(seen) != 13*11-6*5-(5*3-2) {
		t.Fatalf("closes %d tiles", len(seen))
	}
}

func TestWallCrushesAndClosesTile(t *testing.T) {
	g := openGame()
	first := g.clock.Closing[0]
	g.players[0].X, g.players[0].Y = 1.5, 1.5
	g.bombs = []*Bomb{{ID: "b", OwnerID: "1", Cell: first.Cell, ExplodeAt: first.At + 5000, Range: 2}}
	g.items = []Powerup{{ID: "i", Type: "bomb", Cell: first.Cell}}
	jump(g, time.UnixMilli(first.At).UTC())
	snap := g.Snapshot()
	if g.Arena.Tiles[first.Y*Columns+first.X] != Wall || len(snap.ClosedCells) != 1 || snap.ClosedCells[0] != first.Cell {
		t.Fatalf("tile not closed: %+v", snap.ClosedCells)
	}
	if !g.players[0].Eliminated || g.players[0].Lives != 0 || len(g.bombs) != 0 || len(g.items) != 0 {
		t.Fatal("wall left a player, bomb or item behind")
	}
	names := map[string]bool{}
	for _, e := range g.TakeEvents() {
		names[e.Event] = true
	}
	for _, name := range []string{"match.sudden_death", "arena.closed", "player.eliminated", "powerup.destroyed"} {
		if !names[name] {
			t.Fatalf("missing %s in %v", name, names)
		}
	}
	if r := g.Result(); r == nil || r.WinnerID != "1" || r.Reason != "" {
		t.Fatalf("crush did not end the match: %+v", r)
	}
}

func TestTimeUpRanksByLives(t *testing.T) {
	g := New("match", "starlight", roster(3), epoch, 1)
	g.clock.Closing = nil
	g.players[0].Lives, g.players[1].Lives = 1, 3
	g.players[2].Lives = 0
	g.eliminate(g.players[2], "explosion", epoch)
	jump(g, epoch.Add(MatchDuration))
	r := g.Result()
	if r == nil || r.Reason != "time" || r.Draw || r.WinnerID != "1" {
		t.Fatalf("result %+v", r)
	}
	if r.Standings[0].ID != "1" || r.Standings[0].Rank != 1 || r.Standings[1].ID != "0" || r.Standings[1].Rank != 2 || r.Standings[2].Rank != 3 {
		t.Fatalf("standings %+v", r.Standings)
	}

	tied := New("tied", "starlight", roster(2), epoch, 1)
	tied.clock.Closing = nil
	jump(tied, epoch.Add(MatchDuration))
	if r := tied.Result(); r == nil || !r.Draw || r.WinnerID != "" || r.Reason != "time" || r.Standings[0].Rank != 1 || r.Standings[1].Rank != 1 {
		t.Fatalf("equal lives result %+v", r)
	}

	early := New("early", "starlight", roster(2), epoch, 1)
	early.clock.Closing = nil
	jump(early, epoch.Add(MatchDuration-Step))
	if early.Result() != nil {
		t.Fatal("ended before time up")
	}
}

// At time up in AI modes, the side whose best survivor has more lives wins.
func TestAITimeUpComparesLives(t *testing.T) {
	for _, tc := range []struct {
		mode   string
		humans []int
		bot    int
		side   string
		draw   bool
		winner string
	}{
		{"solo", []int{3}, 1, "humans", false, ""},
		{"solo", []int{1}, 2, "ai", false, "ai/ai"},
		{"solo", []int{2}, 2, "draw", true, ""},
		// Co-op: tied human leaders still beat a bot with fewer lives.
		{"coop", []int{2, 2}, 1, "humans", false, ""},
		{"coop", []int{1, 3}, 3, "draw", true, ""},
	} {
		g := NewAIMatch("ai", "starlight", roster(len(tc.humans)), epoch, 1, tc.mode, "easy")
		g.clock.Closing = nil
		for i, lives := range tc.humans {
			g.players[i].Lives = lives
		}
		g.brain.player.Lives = tc.bot
		jump(g, epoch.Add(MatchDuration))
		r := g.Result()
		if r == nil || r.Reason != "time" || r.WinningSide != tc.side || r.Draw != tc.draw || r.WinnerID != tc.winner {
			t.Fatalf("%s %v vs %d: result %+v", tc.mode, tc.humans, tc.bot, r)
		}
		for _, s := range r.Standings {
			if want := 1 + btoi(!tc.draw && s.Team != tc.side); s.Rank != want {
				t.Fatalf("%s %v vs %d: %s rank %d", tc.mode, tc.humans, tc.bot, s.ID, s.Rank)
			}
		}
	}
}

func btoi(b bool) int {
	if b {
		return 1
	}
	return 0
}

func TestRespawnAndAIAvoidClosingTiles(t *testing.T) {
	g := openGame()
	first := g.clock.Closing[0]
	now := time.UnixMilli(first.At).Add(-time.Second).UTC()
	p := g.players[0]
	p.Respawning = true
	g.tryRespawn(p, now)
	if p.Respawning || tileOf(p) == first.Cell || g.closingSoon(tileOf(p), now, closingMargin) {
		t.Fatalf("respawned on closing tile %v", tileOf(p))
	}
	ai := NewAIMatch("ai", "starlight", roster(1), epoch, 1, "solo", "easy")
	danger := ai.danger(now, nil)
	if danger[first.Y*Columns+first.X].end == 0 {
		t.Fatal("AI does not see the closing tile as dangerous")
	}
}

func TestNoClockWhenDisabled(t *testing.T) {
	config := DefaultConfig()
	config.MatchDuration = 0
	g := NewWithConfig("match", "starlight", roster(2), epoch, 1, config)
	jump(g, epoch.Add(10*time.Minute))
	if g.Started().Clock != nil || g.Result() != nil {
		t.Fatal("disabled clock still ends or reports")
	}
}

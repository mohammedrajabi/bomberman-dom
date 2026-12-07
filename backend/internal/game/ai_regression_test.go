package game

import (
	"math"
	"testing"
	"time"
)

// sealedRow walls off rows y-1 and y+1 so row y is a one-lane corridor.
func sealedRow(g *Game, y int) {
	for x := 1; x < Columns-1; x++ {
		g.Arena.Tiles[(y-1)*Columns+x] = Wall
		g.Arena.Tiles[(y+1)*Columns+x] = Wall
	}
}

// Stopping short of a center leaves the body overlapping the previous tile,
// which a blast there still hits.
func TestAIStopsOnTileCenter(t *testing.T) {
	g := aiFixture(1, "hard")
	b := g.brain
	p := b.player
	p.X, p.Y = 3.5, 3.5
	g.players[0].X, g.players[0].Y = 11.5, 9.5
	b.nextThink = epoch.Add(time.Hour)
	// 1 tile at 3 tiles/s is 6.67 steps: the stop lands inside a step.
	b.target, b.walking = Cell{4, 3}, true
	for tick := 1; tick <= 10; tick++ {
		g.Advance(epoch.Add(time.Duration(tick) * Step))
	}
	if b.walking || p.Held || math.Abs(p.X-4.5) > .01 || p.Y != 3.5 {
		t.Fatalf("stopped at (%.3f, %.3f) walking %v held %v", p.X, p.Y, b.walking, p.Held)
	}
	if got := covered(p); len(got) != 1 || got[0] != (Cell{4, 3}) {
		t.Fatal("body still overlaps", got)
	}
}

// Part-way along an edge the way ahead is shorter than a tile and the way
// back longer; counting a full tile both ways hid real escapes.
func TestAITravelIsMeasuredFromTheBody(t *testing.T) {
	p := &Player{X: 3.8, Y: 3.5}
	if math.Abs(travel(p, 0, 0, Cell{4, 3})-.7) > 1e-9 || math.Abs(travel(p, 0, 0, Cell{2, 3})-1.3) > 1e-9 {
		t.Fatal("first move", travel(p, 0, 0, Cell{4, 3}), travel(p, 0, 0, Cell{2, 3}))
	}
	if travel(p, 1, .7, Cell{5, 3}) != 1.7 {
		t.Fatal("later moves add a full tile")
	}
	if len(covered(p)) != 2 || math.Abs(offCenter(p)-.3) > 1e-9 {
		t.Fatal("body between tiles", covered(p), offCenter(p))
	}
}

// The bot only bombs when the escape fits a fuse shortened by escapeSlack.
func TestAIBombNeedsEscapeSlack(t *testing.T) {
	for _, tc := range []struct {
		flames int
		bomb   bool
	}{{3, true}, {4, false}} {
		g := aiFixture(1, "hard")
		sealedRow(g, 3)
		p := g.brain.player
		p.X, p.Y, p.FlameRange = 1.5, 3.5, tc.flames
		g.players[0].X, g.players[0].Y = 3.5, 3.5
		// Range 4 needs five tiles (1.67s) to clear: inside the 2s fuse,
		// but not inside the fuse minus the slack.
		g.driveBot(epoch)
		if placed := len(g.bombs) > 0; placed != tc.bomb {
			t.Fatalf("range %d: placed %v, want %v", tc.flames, placed, tc.bomb)
		}
	}
}

// A closing wall removes a bomb instead of detonating it. Treating the
// marked tile as burning made the bot see its own bomb as already exploding
// and freeze in place.
func TestAIClosingWallsDoNotDetonateBombs(t *testing.T) {
	g := aiFixture(1, "hard")
	g.clock = &MatchClock{EndsAt: epoch.Add(time.Minute).UnixMilli(), Closing: []Closing{
		{Cell{3, 4}, epoch.Add(time.Second).UnixMilli()},
		{Cell{8, 8}, epoch.Add(4 * time.Second).UnixMilli()},
		{Cell{9, 9}, epoch.Add(10 * time.Second).UnixMilli()},
	}}
	bomb := &Bomb{Cell: Cell{3, 4}, Range: 2, OwnerID: g.brain.player.ID, ExplodeAt: epoch.Add(2 * time.Second).UnixMilli()}
	g.bombs = []*Bomb{bomb}
	h := g.danger(epoch, nil)
	if got := h[5*Columns+3]; got.begin != bomb.ExplodeAt {
		t.Fatal("bomb on a closing tile counted as triggered", got)
	}
	if got := h[4*Columns+3]; got.begin != epoch.UnixMilli() || got.end != math.MaxInt64 {
		t.Fatal("closing tile", got)
	}
	// Closing after a bomb cycle: never a safe rest, but walkable until near.
	if got := h[8*Columns+8]; got.begin != epoch.Add(4*time.Second-closingMargin).UnixMilli() || got.end != math.MaxInt64 {
		t.Fatal("upcoming closing", got)
	}
	if h[9*Columns+9].end != 0 {
		t.Fatal("far closing marked early")
	}
}

// Hard values a bomb that leaves the rival no way out far above one the
// rival can simply walk away from.
func TestHardSpotsTraps(t *testing.T) {
	score := func(level string, trapped bool) int {
		g := aiFixture(1, level)
		sealedRow(g, 3)
		if !trapped {
			g.Arena.Tiles[2*Columns+1] = Empty // A side exit out of the blast.
		}
		// The rival sits in a dead end behind the bomb tile.
		g.players[0].X, g.players[0].Y = 1.5, 3.5
		value, _, attack := g.positionValue(Cell{3, 3}, epoch)
		if !attack {
			t.Fatal(level, "rival in line not attacked")
		}
		return value
	}
	if trap := score("hard", true) - score("hard", false); trap < 50 {
		t.Fatal("hard ignored the trap", trap)
	}
	if score("normal", true) != score("normal", false) {
		t.Fatal("trap search is hard only")
	}
}

// The hunt map follows real routes and charges for blocks in the way.
func TestAIHuntMapFollowsRoutes(t *testing.T) {
	g := aiFixture(1, "hard")
	sealedRow(g, 3)
	g.players[0].X, g.players[0].Y = 1.5, 3.5
	g.Arena.Tiles[3*Columns+3] = Block
	hunt := g.huntMap()
	if hunt[3*Columns+2] != 1 || hunt[3*Columns+4] != 6 {
		t.Fatal("route costs", hunt[3*Columns+2], hunt[3*Columns+4])
	}
	if hunt[5*Columns+1] < 1<<20 {
		t.Fatal("reached a tile through walls")
	}
}

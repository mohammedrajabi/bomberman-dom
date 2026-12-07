package game

import (
	"fmt"
	"math"
	"reflect"
	"testing"
	"time"
)

var epoch = time.Date(2026, 11, 27, 0, 0, 0, 0, time.UTC)

func roster(n int) []Identity {
	result := make([]Identity, n)
	for i := range n {
		result[i] = Identity{ID: fmt.Sprint(i), Nickname: fmt.Sprintf("Player%d", i), SkinID: "red", Connected: true}
	}
	return result
}

func openGame() *Game {
	g := New("match", "starlight", roster(2), epoch, 1)
	for y := 1; y < Rows-1; y++ {
		for x := 1; x < Columns-1; x++ {
			g.Arena.Tiles[y*Columns+x] = Empty
		}
	}
	return g
}

func input(t *testing.T, g *Game, sequence uint64, direction string, moving bool) {
	t.Helper()
	if code, message := g.Input("0", Input{sequence, direction, moving}, epoch); code != "" {
		t.Fatalf("unexpected input error %s: %s", code, message)
	}
}

func ticks(g *Game, n int) {
	for range n {
		g.Advance(g.lastStep.Add(Step))
	}
}

func near(t *testing.T, got, want float64) {
	t.Helper()
	if math.Abs(got-want) > 1e-7 {
		t.Fatalf("got %.9f want %.9f", got, want)
	}
}

func TestMapGeneration(t *testing.T) {
	if !reflect.DeepEqual(Generate(7), Generate(7)) {
		t.Fatal("same seed changed layout")
	}
	if reflect.DeepEqual(Generate(7), Generate(8)) {
		t.Fatal("different seeds produced identical blocks")
	}
	for seed := int64(0); seed < 100; seed++ {
		a := Generate(seed)
		if a.Columns != 15 || a.Rows != 13 || len(a.Tiles) != 195 {
			t.Fatal("wrong map dimensions")
		}
		blocks := 0
		for y := range Rows {
			for x := range Columns {
				tile := a.Tiles[y*Columns+x]
				fixed := x == 0 || y == 0 || x == Columns-1 || y == Rows-1 || x%2 == 0 && y%2 == 0
				if fixed != (tile == Wall) {
					t.Fatalf("seed %d: incorrect fixed wall at %d,%d", seed, x, y)
				}
				if tile != Empty && tile != Wall && tile != Block {
					t.Fatal("unknown tile type")
				}
				if !fixed && safeSpawn(x, y) && tile != Empty {
					t.Fatalf("unsafe spawn route at %d,%d", x, y)
				}
				if tile == Block {
					blocks++
				}
			}
		}
		if blocks == 0 {
			t.Fatal("no random blocks")
		}
		for _, spawn := range Spawns {
			if !a.fits(spawn.X, spawn.Y) {
				t.Fatal("blocked spawn")
			}
			x, y := int(spawn.X), int(spawn.Y)
			dx, dy := 1, 1
			if x > Columns/2 {
				dx = -1
			}
			if y > Rows/2 {
				dy = -1
			}
			for distance := 1; distance <= 2; distance++ {
				if a.Solid(x+dx*distance, y) || a.Solid(x, y+dy*distance) {
					t.Fatal("escape path blocked")
				}
			}
		}
	}
}

func TestSpawnAssignmentsAndThemes(t *testing.T) {
	for n := 2; n <= 4; n++ {
		g := New("match", "starlight", roster(n), epoch, 2)
		positions := make(map[Point]bool)
		for i, p := range g.Snapshot().Players {
			point := Point{p.X, p.Y}
			if positions[point] || p.ID != fmt.Sprint(i) || p.Nickname != fmt.Sprintf("Player%d", i) || !g.Arena.fits(p.X, p.Y) {
				t.Fatal("invalid spawn assignment")
			}
			positions[point] = true
		}
	}
	starlight := New("m", "starlight", roster(2), epoch, 3)
	for _, theme := range []string{"frost", "candy"} {
		other := New("m", theme, roster(2), epoch, 3)
		if !reflect.DeepEqual(starlight.Arena, other.Arena) {
			t.Fatal("theme altered collision layout")
		}
	}
}

func TestFourDirectionsAndFixedSpeed(t *testing.T) {
	for _, tc := range []struct {
		direction string
		x, y      float64
	}{{"up", 7.5, 3.5}, {"down", 7.5, 9.5}, {"left", 4.5, 6.5}, {"right", 10.5, 6.5}} {
		t.Run(tc.direction, func(t *testing.T) {
			g := openGame()
			g.players[0].X, g.players[0].Y = 7.5, 6.5
			input(t, g, 1, tc.direction, true)
			ticks(g, 20)
			near(t, g.players[0].X, tc.x)
			near(t, g.players[0].Y, tc.y)
			if g.tick != 20 || !g.players[0].Moving {
				t.Fatal("continuous motion/tick incorrect")
			}
		})
	}
}

func TestCollisionAndBoundaries(t *testing.T) {
	for _, tile := range []Tile{Wall, Block} {
		t.Run(string(tile), func(t *testing.T) {
			g := openGame()
			p := g.players[0]
			p.X, p.Y = 3.5, 3.5
			g.Arena.Tiles[3*Columns+4] = tile
			input(t, g, 1, "right", true)
			ticks(g, 40)
			near(t, p.X, 3.5)
			near(t, p.Y, 3.5)
			if p.Moving || !g.Arena.fits(p.X, p.Y) {
				t.Fatal("player intersects obstacle or keeps moving at wall")
			}
		})
	}
	for _, tc := range []struct {
		direction string
		x, y      float64
	}{{"left", 1.5, 6.5}, {"right", 13.5, 6.5}, {"up", 7.5, 1.5}, {"down", 7.5, 11.5}} {
		g := openGame()
		p := g.players[0]
		p.X, p.Y = 7.5, 6.5
		input(t, g, 1, tc.direction, true)
		ticks(g, 120)
		near(t, p.X, tc.x)
		near(t, p.Y, tc.y)
	}
	// A large swept displacement must not tunnel through a one-tile block.
	g := openGame()
	g.Arena.Tiles[3*Columns+4] = Block
	near(t, g.Arena.sweep(3.5, 3.5, 8, true), 3.5)
}

func TestStopTurnAndNoDiagonalAdvantage(t *testing.T) {
	g := openGame()
	p := g.players[0]
	p.X, p.Y = 3.5, 3.5
	input(t, g, 1, "right", true)
	ticks(g, 4)
	near(t, p.X, 4.1)
	input(t, g, 2, "right", false)
	ticks(g, 10)
	near(t, p.X, 4.1)
	input(t, g, 3, "left", true)
	ticks(g, 4)
	near(t, p.X, 3.5)
	input(t, g, 4, "up", true)
	ticks(g, 4)
	near(t, p.Y, 2.9)
	for i := range 20 {
		oldX, oldY := p.X, p.Y
		direction := "right"
		if i%2 == 0 {
			direction = "down"
		}
		input(t, g, uint64(i+5), direction, true)
		ticks(g, 1)
		if math.Abs(p.X-oldX)+math.Abs(p.Y-oldY) > Speed*Step.Seconds()+epsilon {
			t.Fatal("turning gained diagonal speed")
		}
	}
}

func TestInputValidationOrderingAndRateLimit(t *testing.T) {
	g := openGame()
	if code, _ := g.Input("unknown", Input{1, "up", true}, epoch); code != "not_in_match" {
		t.Fatal("unidentified movement accepted")
	}
	for _, invalid := range []Input{{0, "up", true}, {MaxSequence + 1, "up", true}, {1, "diagonal", true}} {
		if code, _ := g.Input("0", invalid, epoch); code == "" {
			t.Fatal("invalid input accepted")
		}
	}
	input(t, g, 2, "right", true)
	input(t, g, 1, "left", true)
	input(t, g, 2, "up", false)
	if p := g.players[0]; p.Direction != "right" || !p.inputMoving || p.Sequence != 2 {
		t.Fatal("stale input replaced current direction")
	}
	for i := uint64(3); i <= 41; i++ {
		input(t, g, i, "right", true)
	}
	if code, _ := g.Input("0", Input{42, "up", true}, epoch); code != "input_rate_limited" {
		t.Fatal("input flood not limited")
	}
	input(t, g, 43, "right", false)
	if g.players[0].inputMoving {
		t.Fatal("rate limiter blocked release")
	}
	if code, _ := g.Input("0", Input{44, "up", true}, epoch.Add(time.Second)); code != "" {
		t.Fatal("rate limit did not refill")
	}
}

func TestDisconnectResumeAndPermanentLeave(t *testing.T) {
	g := openGame()
	input(t, g, 5, "right", true)
	ticks(g, 5)
	x := g.players[0].X
	g.SetConnection("0", false, false)
	ticks(g, 10)
	near(t, g.players[0].X, x)
	if code, _ := g.Input("0", Input{6, "right", true}, epoch); code != "not_in_match" {
		t.Fatal("disconnected player moved")
	}
	g.SetConnection("0", true, false)
	near(t, g.players[0].X, x)
	if p := g.players[0]; !p.Connected || p.Sequence != 0 || p.inputMoving {
		t.Fatal("resume did not reset connection input")
	}
	input(t, g, 1, "left", true)
	ticks(g, 1)
	g.SetConnection("0", false, true)
	if p := g.Snapshot().Players[0]; !p.PermanentlyDisconnected || p.Moving {
		t.Fatal("permanent disconnect missing")
	}
}

func TestFixedStepAndSnapshotIsolation(t *testing.T) {
	g := openGame()
	input(t, g, 1, "right", true)
	if g.Advance(epoch.Add(49 * time.Millisecond)) {
		t.Fatal("stepped before fixed deadline")
	}
	g.Advance(epoch.Add(50 * time.Millisecond))
	near(t, g.players[0].X, 1.65)
	g.Advance(epoch.Add(170 * time.Millisecond))
	near(t, g.players[0].X, 1.95)
	before := g.players[0].X
	g.Advance(epoch.Add(time.Minute))
	if g.players[0].X-before > Speed*.25+epsilon {
		t.Fatal("unbounded catch-up after stall")
	}
	snapshot := g.Snapshot()
	snapshot.Players[0].X = 999
	if g.players[0].X == 999 || snapshot.MatchID != "match" || snapshot.ServerTime <= 0 {
		t.Fatal("snapshot not isolated or timing missing")
	}
}

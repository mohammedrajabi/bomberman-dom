package game

import (
	"math"
	"reflect"
	"testing"
	"time"
)

func place(t *testing.T, g *Game, id string, now time.Time) {
	t.Helper()
	if code, message := g.PlaceBomb(id, now); code != "" {
		t.Fatalf("bomb rejected %s: %s", code, message)
	}
}
func contains(cells []Cell, want Cell) bool {
	for _, c := range cells {
		if c == want {
			return true
		}
	}
	return false
}

func TestBombPlacementValidation(t *testing.T) {
	g := openGame()
	place(t, g, "0", epoch)
	bomb := g.Snapshot().Bombs[0]
	if bomb.Cell != (Cell{1, 1}) || bomb.ExplodeAt != epoch.Add(2*time.Second).UnixMilli() || bomb.Range != 2 || bomb.OwnerID != "0" {
		t.Fatalf("incorrect bomb %+v", bomb)
	}
	if code, _ := g.PlaceBomb("0", epoch.Add(time.Millisecond)); code != "bomb_rate_limited" {
		t.Fatal("bomb flood accepted")
	}
	g.players[0].X = 2.5
	if code, _ := g.PlaceBomb("0", epoch.Add(100*time.Millisecond)); code != "bomb_capacity" {
		t.Fatal("capacity exceeded")
	}
	g.players[1].X, g.players[1].Y = 1.5, 1.5
	if code, _ := g.PlaceBomb("1", epoch.Add(100*time.Millisecond)); code != "bomb_tile_occupied" {
		t.Fatal("duplicate tile accepted")
	}
	for _, tc := range []struct {
		name  string
		setup func(*Game)
	}{
		{"disconnected", func(g *Game) { g.players[0].Connected = false }},
		{"spectator", func(g *Game) { g.players[0].Eliminated = true }},
		{"wall", func(g *Game) { g.Arena.Tiles[1*Columns+1] = Wall }},
		{"block", func(g *Game) { g.Arena.Tiles[1*Columns+1] = Block }},
	} {
		t.Run(tc.name, func(t *testing.T) {
			g := openGame()
			tc.setup(g)
			if code, _ := g.PlaceBomb("0", epoch); code == "" {
				t.Fatal("invalid placement accepted")
			}
		})
	}
	if code, _ := openGame().PlaceBomb("stranger", epoch); code != "not_in_match" {
		t.Fatal("unauthenticated bomb")
	}
}

func TestPlayerCanLeaveARivalBombPlacedUnderThem(t *testing.T) {
	g := openGame()
	p, rival := g.players[0], g.players[1]
	// The rival's bomb lands on tile (3,3) while the player still overlaps it.
	rival.X, rival.Y = 3.5, 3.5
	p.X, p.Y = 3.9, 3.5
	place(t, g, rival.ID, epoch)
	rival.X, rival.Y = 9.5, 9.5
	if b := g.bombs[0]; !b.passes(p.ID) || !b.passes(rival.ID) {
		t.Fatal("players on the tile did not get passage", b.Passage)
	}
	input(t, g, 1, "right", true)
	ticks(g, 6)
	if p.X <= 4.5 || g.bombs[0].passes(p.ID) {
		t.Fatal("player stayed stuck on the rival bomb", p.X)
	}
	// Once off the tile the bomb is solid for them again.
	input(t, g, 2, "left", true)
	ticks(g, 10)
	if p.X < 4.5-1e-9 {
		t.Fatal("player re-entered the rival bomb", p.X)
	}
}

func TestBombOwnerExitAndReentryCollision(t *testing.T) {
	g := openGame()
	p := g.players[0]
	p.X, p.Y = 3.5, 3.5
	g.players[1].X, g.players[1].Y = 5.5, 3.5
	place(t, g, "0", epoch)
	input(t, g, 1, "right", true)
	ticks(g, 1)
	if !g.bombs[0].passes(p.ID) || !intersects(p, g.bombs[0].Cell) {
		t.Fatal("owner passage revoked before full exit")
	}
	// At 3 tiles/s, fully clearing the original tile takes a full tile of travel.
	ticks(g, 6)
	if g.bombs[0].passes(p.ID) || intersects(p, g.bombs[0].Cell) {
		t.Fatal("owner passage not revoked on full exit")
	}
	input(t, g, 2, "left", true)
	ticks(g, 5)
	near(t, p.X, 4.5)
	if code, _ := g.Input("1", Input{1, "left", true}, g.lastStep); code != "" {
		t.Fatal(code)
	}
	ticks(g, 15)
	near(t, g.players[1].X, 4.5)
	if len(g.bombs) != 1 {
		t.Fatal("bomb unexpectedly expired")
	}
}

func TestFuseAndFlameLifetime(t *testing.T) {
	g := openGame()
	place(t, g, "0", epoch)
	ticks(g, 39)
	if len(g.bombs) != 1 || len(g.flames) != 0 {
		t.Fatal("fuse fired early")
	}
	ticks(g, 1)
	if len(g.bombs) != 0 || len(g.flames) != 1 || g.players[0].Lives != 2 {
		t.Fatal("fuse or initial hit missing")
	}
	ticks(g, 7)
	if len(g.flames) != 1 || g.players[0].Lives != 2 {
		t.Fatal("flame ended early or caused duplicate damage")
	}
	ticks(g, 1)
	if len(g.flames) != 0 {
		t.Fatal("flame outlived 400 ms")
	}
}

func TestExplosionRangeBlockDestructionAndWalls(t *testing.T) {
	g := openGame()
	g.players[0].X, g.players[0].Y = 5.5, 5.5
	g.Arena.Tiles[4*Columns+5] = Wall
	g.Arena.Tiles[5*Columns+6] = Block
	place(t, g, "0", epoch)
	ticks(g, 40)
	cells := g.flames[0].Tiles
	for _, want := range []Cell{{5, 5}, {5, 6}, {5, 7}, {4, 5}, {3, 5}, {6, 5}} {
		if !contains(cells, want) {
			t.Fatalf("missing flame %+v", want)
		}
	}
	for _, stop := range []Cell{{5, 4}, {5, 3}, {7, 5}, {5, 8}, {2, 5}} {
		if contains(cells, stop) {
			t.Fatalf("flame passed blocker/range %+v", stop)
		}
	}
	if g.Arena.Tiles[4*Columns+5] != Wall || g.Arena.Tiles[5*Columns+6] != Empty || g.players[0].Stats.BlocksDestroyed != 1 || g.mapRevision != 1 {
		t.Fatal("incorrect map destruction/statistics")
	}
	if g.Started().Arena.Solid(6, 5) {
		t.Fatal("reconnect map still contains destroyed block")
	}
	if g.Arena.sweep(5.5, 5.5, .4, true) < 5.9-epsilon {
		t.Fatal("destroyed block still collides")
	}
}

func chainFixture(t *testing.T) *Game {
	g := openGame()
	g.players[0].X, g.players[0].Y = 5.5, 5.5
	g.players[1].X, g.players[1].Y = 7.5, 5.5
	place(t, g, "0", epoch)
	place(t, g, "1", epoch.Add(time.Second))
	ticks(g, 40)
	return g
}
func TestChainReactionsAreImmediateUniqueAndDeterministic(t *testing.T) {
	g := chainFixture(t)
	if len(g.bombs) != 0 || len(g.flames) != 2 {
		t.Fatal("chain did not detonate both bombs immediately")
	}
	for _, p := range g.players {
		if p.Lives != 2 {
			t.Fatal("overlapping flames removed multiple lives")
		}
	}
	events := g.TakeEvents()
	exploded := 0
	seen := map[string]bool{}
	for _, event := range events {
		if event.Event == "bomb.exploded" {
			flame := event.Data.(Flame)
			if seen[flame.BombID] {
				t.Fatal("duplicate detonation")
			}
			seen[flame.BombID] = true
			exploded++
		}
	}
	if exploded != 2 {
		t.Fatal("missing chain events")
	}
	other := chainFixture(t)
	if !reflect.DeepEqual(g.Snapshot(), other.Snapshot()) || !reflect.DeepEqual(events, other.TakeEvents()) {
		t.Fatal("identical commands produced nondeterministic combat")
	}
	ticks(g, 1)
	for _, event := range g.TakeEvents() {
		if event.Event == "bomb.exploded" {
			t.Fatal("bomb detonated twice")
		}
	}
}

func TestSameWaveBlocksStopEveryBlast(t *testing.T) {
	g := openGame()
	g.players[0].X, g.players[0].Y = 3.5, 5.5
	g.players[1].X, g.players[1].Y = 5.5, 3.5
	for _, p := range g.players {
		p.FlameRange = 4
	}
	g.Arena.Tiles[5*Columns+5] = Block
	place(t, g, "0", epoch)
	place(t, g, "1", epoch)
	ticks(g, 40)
	for _, flame := range g.flames {
		if contains(flame.Tiles, Cell{6, 5}) || contains(flame.Tiles, Cell{5, 6}) {
			t.Fatal("second blast propagated through a same-wave destroyed block")
		}
	}
	if g.mapRevision != 1 || g.players[0].Stats.BlocksDestroyed+g.players[1].Stats.BlocksDestroyed != 1 {
		t.Fatal("block counted twice")
	}
}

func TestDamageInvincibilityAndElimination(t *testing.T) {
	g := openGame()
	p := g.players[0]
	g.flames = []Flame{{ID: "a", OwnerID: "1", Tiles: []Cell{{1, 1}}, ExpiresAt: epoch.Add(10 * time.Second).UnixMilli()}, {ID: "b", OwnerID: "1", Tiles: []Cell{{1, 1}}}}
	g.damagePlayers(epoch)
	if p.Lives != 2 || p.InvincibleUntil != epoch.Add(1250*time.Millisecond).UnixMilli() {
		t.Fatal("first damage incorrect")
	}
	p.X, p.Y = 1.5, 1.5 // Re-enter the hazard after respawning.
	g.damagePlayers(epoch.Add(1249 * time.Millisecond))
	if p.Lives != 2 {
		t.Fatal("invincibility ended early")
	}
	g.damagePlayers(epoch.Add(1250 * time.Millisecond))
	if p.Lives != 1 {
		t.Fatal("invincibility did not expire")
	}
	p.X, p.Y = 1.5, 1.5
	g.damagePlayers(epoch.Add(2500 * time.Millisecond))
	if !p.Eliminated || p.Lives != 0 || p.Moving || g.players[1].Stats.Eliminations != 1 {
		t.Fatal("third hit did not eliminate")
	}
	if code, _ := g.Input("0", Input{1, "right", true}, epoch); code != "spectator" {
		t.Fatal("eliminated player moved")
	}
	if code, _ := g.PlaceBomb("0", epoch); code != "spectator" {
		t.Fatal("eliminated player placed bomb")
	}
}

func TestWinnerDrawAndSingleCompletion(t *testing.T) {
	for _, draw := range []bool{false, true} {
		t.Run(map[bool]string{false: "winner", true: "draw"}[draw], func(t *testing.T) {
			g := openGame()
			g.players[0].Lives = 1
			cells := []Cell{{1, 1}}
			if draw {
				g.players[1].Lives = 1
				cells = append(cells, Cell{13, 11})
			}
			g.flames = []Flame{{ID: "final", OwnerID: "1", Tiles: cells, ExpiresAt: epoch.Add(time.Second).UnixMilli()}}
			g.damagePlayers(epoch)
			g.ResolveResult(epoch)
			result := g.Result()
			if result == nil || result.Draw != draw || (!draw && result.WinnerID != "1") || (draw && result.WinnerID != "") {
				t.Fatalf("incorrect result %+v", result)
			}
			if code, _ := g.PlaceBomb("1", epoch); code != "match_ended" {
				t.Fatal("bomb accepted after end")
			}
			if code, _ := g.Input("1", Input{10, "up", true}, epoch); code != "match_ended" {
				t.Fatal("movement accepted after end")
			}
			g.ResolveResult(epoch.Add(time.Second))
			if g.Result() != result || g.Advance(epoch.Add(time.Second)) {
				t.Fatal("match ended or simulated twice")
			}
		})
	}
}

func TestBombPlacedInExistingFlameChainsNextStep(t *testing.T) {
	g := openGame()
	g.flames = []Flame{{ID: "old", OwnerID: "1", Tiles: []Cell{{1, 1}}, ExpiresAt: epoch.Add(400 * time.Millisecond).UnixMilli()}}
	place(t, g, "0", epoch)
	if math.Abs(g.players[0].X-1.5) > epsilon {
		t.Fatal("placement changed player position")
	}
	ticks(g, 1)
	if len(g.bombs) != 0 || len(g.flames) != 2 {
		t.Fatal("bomb ignored an active flame")
	}

}

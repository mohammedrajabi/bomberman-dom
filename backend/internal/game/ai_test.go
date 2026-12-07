package game

import (
	"math"
	"testing"
	"time"
)

func aiFixture(n int, level string) *Game {
	mode := "coop"
	if n == 1 {
		mode = "solo"
	}
	g := NewAIMatch("test", "starlight", roster(n), epoch, 4, mode, level)
	for y := 1; y < Rows-1; y++ {
		for x := 1; x < Columns-1; x++ {
			g.Arena.Tiles[y*Columns+x] = Empty
		}
	}
	return g
}
func TestAIDriveAndEscape(t *testing.T) {
	for _, level := range []string{"easy", "normal", "hard"} {
		t.Run(level, func(t *testing.T) {
			g := aiFixture(1, level)
			b := g.brain.player
			b.X, b.Y = 4.5, 3.5
			g.players[0].X, g.players[0].Y = 6.5, 3.5
			g.Arena.Tiles[2*Columns+4] = Wall
			for tick := 1; tick <= 42; tick++ {
				x, y := b.X, b.Y
				g.Advance(epoch.Add(time.Duration(tick) * Step))
				if math.Abs(b.X-x)+math.Abs(b.Y-y) > Speed*Step.Seconds()+epsilon || g.Arena.Solid(int(b.X), int(b.Y)) {
					t.Fatal("illegal movement", b.X, b.Y)
				}
			}
			if b.Stats.BombsPlaced == 0 || b.Lives != 3 || g.players[0].Lives >= 3 {
				t.Fatalf("attack/escape failed: bombs %d lives %d/%d", b.Stats.BombsPlaced, b.Lives, g.players[0].Lives)
			}
		})
	}
}
func TestAIDangerAndPath(t *testing.T) {
	g := aiFixture(1, "hard")
	p := g.brain.player
	p.X, p.Y = 3.5, 3.5
	a := &Bomb{Cell: Cell{3, 3}, Range: 3, ExplodeAt: epoch.Add(time.Second).UnixMilli()}
	b := &Bomb{Cell: Cell{5, 3}, Range: 3, ExplodeAt: epoch.Add(5 * time.Second).UnixMilli()}
	g.bombs = []*Bomb{a, b}
	g.Arena.Tiles[5*Columns+5] = Block
	h := g.danger(epoch, nil)
	if h[4*Columns+5].begin != a.ExplodeAt || h[6*Columns+5].end != 0 {
		t.Fatal("chain or block projection")
	}
	c, action := g.planBot(epoch, h, true)
	if action != "escape" || distance(c, tileOf(p)) != 1 {
		t.Fatal(c, action)
	}
	a.Manual = true
	if g.danger(epoch, nil)[4*Columns+5].begin != epoch.UnixMilli() {
		t.Fatal("ignored remote trigger")
	}
	g.bombs = nil
	for _, d := range blastDirections {
		g.Arena.Tiles[(3+d.Y)*Columns+3+d.X] = Wall
	}
	g.players[0].X, g.players[0].Y = 3.5, 3.5
	g.driveBot(epoch)
	if len(g.bombs) > 0 {
		t.Fatal("bombed without escape")
	}
}
func TestAICollectAndDetonate(t *testing.T) {
	g := aiFixture(1, "normal")
	p := g.brain.player
	for _, kind := range []string{"bomb", "flame", "speed", "bomb-pass", "block-pass", "detonator", "extra-life", "bomb-push"} {
		advancedItem(g, p, kind)
	}
	if p.Abilities != (Abilities{true, true, true, true}) || p.Lives != 4 || p.FlameRange != 3 || p.Speed != 3.5 || p.BombCapacity != 2 {
		t.Fatal(p)
	}
	place(t, g, p.ID, epoch)
	p.X, p.Y = 5.5, 5.5
	g.driveBot(epoch.Add(Step))
	if !g.bombs[0].Triggered {
		t.Fatal("bot didn't trigger safe remote bomb")
	}
	fresh := aiFixture(1, "normal").Started()
	if fresh.Players[1].Abilities != (Abilities{}) || fresh.Players[1].Lives != 3 || !fresh.Players[1].AI {
		t.Fatal("fresh AI defaults")
	}
}
func TestCooperativeDamageAndOutcomes(t *testing.T) {
	for _, side := range []string{"humans", "ai", "draw"} {
		g := aiFixture(3, "normal")
		p := g.players
		b := g.brain.player
		for _, q := range p {
			q.X, q.Y = 3.5, 3.5
		}
		g.flames = []Flame{{OwnerID: p[0].ID, Tiles: []Cell{{3, 3}}}}
		g.damagePlayers(epoch)
		if p[0].Lives != 2 || b.Lives != 2 || p[1].Lives != 3 || p[2].Lives != 3 {
			t.Fatal("friendly fire or self damage")
		}
		for _, q := range p {
			q.X, q.Y = 5.5, 5.5
			q.Lives = 1
			q.InvincibleUntil = 0
		}
		if side == "humans" {
			p[0].X = 7.5
			p[1].X = 7.5
		}
		if side == "ai" {
			b.X = 7.5
		}
		g.flames = []Flame{{OwnerID: b.ID, Tiles: []Cell{{5, 5}}}}
		g.damagePlayers(epoch)
		g.ResolveResult(epoch)
		if g.result == nil || g.result.WinningSide != side || g.result.Draw != (side == "draw") {
			t.Fatal(side, g.result)
		}
		for _, s := range g.result.Standings {
			if side == "humans" && s.ID != b.ID && s.Rank != 1 {
				t.Fatal("eliminated teammate lost")
			}
		}
	}
}
func BenchmarkAIMatchStep(b *testing.B) {
	for _, n := range []int{1, 3} {
		mode := "solo"
		if n == 3 {
			mode = "coop"
		}
		b.Run(mode, func(b *testing.B) {
			g := aiFixture(n, "hard")
			now := epoch
			b.ReportAllocs()
			b.ResetTimer()
			for i := 0; i < b.N; i++ {
				if g.result != nil || i%600 == 0 {
					g = NewAIMatch("bench", "frost", roster(n), now, int64(i), mode, "hard")
				}
				now = now.Add(Step)
				g.Advance(now)
				g.TakeEvents()
				g.Snapshot()
			}
		})
	}
}
func TestDifficultyChangesDecisionsOnly(t *testing.T) {
	easy, hard := aiFixture(1, "easy"), aiFixture(1, "hard")
	bot := easy.brain.player
	for _, g := range []*Game{easy, hard} {
		p := g.brain.player
		p.X, p.Y = 3.5, 3.5
		g.players[0].X, g.players[0].Y = 10.5, 8.5
		g.items = []Powerup{{Cell: Cell{2, 3}, Type: "speed", ActiveAt: epoch.UnixMilli()}}
		if p.Speed != Speed || p.Lives != 3 || p.BombCapacity != 1 || p.FlameRange != 2 || p.Abilities != (Abilities{}) {
			t.Fatal("difficulty changed stats")
		}
	}
	if easy.brain.rules.think <= hard.brain.rules.think {
		t.Fatal("reaction timing")
	}
	hardScore, _, _ := hard.positionValue(Cell{2, 3}, epoch)
	easyScore, _, _ := easy.positionValue(Cell{2, 3}, epoch)
	if hardScore <= easyScore {
		t.Fatal("pickup priority")
	}
	// Place a pickup across a destructible block in a sealed corridor.
	for x := 1; x <= 6; x++ {
		easy.Arena.Tiles[2*Columns+x] = Wall
		easy.Arena.Tiles[4*Columns+x] = Wall
	}
	easy.Arena.Tiles[3*Columns+2] = Block
	easy.Arena.Tiles[3*Columns+4] = Wall
	easy.items = []Powerup{{Cell: Cell{1, 3}, Type: "speed"}}
	bot.BlockPass = true
	easy.brain.rules.pickupBonus = 100
	next, _ := easy.planBot(epoch, dangerGrid{}, false)
	if next != (Cell{2, 3}) {
		t.Fatal("block passage route", next)
	}
	easy.bombs = []*Bomb{{Cell: Cell{2, 3}, OwnerID: "other"}}
	next, _ = easy.planBot(epoch, dangerGrid{}, false)
	if next == (Cell{2, 3}) {
		t.Fatal("walked through bomb without ability")
	}
	bot.BombPass = true
	next, _ = easy.planBot(epoch, dangerGrid{}, false)
	if next != (Cell{2, 3}) {
		t.Fatal("bomb pass route", next)
	}
}
func TestAIPushToEscape(t *testing.T) {
	g := aiFixture(1, "normal")
	p := g.brain.player
	p.X, p.Y = 3.5, 3.5
	for _, c := range []Cell{{2, 3}, {3, 2}, {3, 4}} {
		g.Arena.Tiles[c.Y*Columns+c.X] = Wall
	}
	advancedItem(g, p, "bomb-push")
	bomb := &Bomb{OwnerID: "0", ID: "barrier", Cell: Cell{4, 3}, Range: 2, ExplodeAt: epoch.Add(2 * time.Second).UnixMilli()}
	g.bombs = []*Bomb{bomb}
	for i := 1; i <= 8; i++ {
		g.Advance(epoch.Add(time.Duration(i) * Step))
	}
	if bomb.X != 5 || p.X <= 3.7 {
		t.Fatal("bot did not push on escape route", bomb.X, p.X)
	}
}

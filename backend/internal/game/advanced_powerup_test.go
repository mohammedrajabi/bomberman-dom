package game

import (
	"math/rand"
	"testing"
	"time"
)

func advancedItem(g *Game, p *Player, kind string) {
	g.items = append(g.items, Powerup{ID: g.entityID("test-item"), Type: kind, Cell: Cell{int(p.X), int(p.Y)}})
	g.collectItems(g.lastStep)
}
func TestAdvancedAcquisitionAndLifeSafety(t *testing.T) {
	g := openGame()
	p := g.players[0]
	p.InvincibleUntil = epoch.Add(time.Second).UnixMilli()
	for _, kind := range []string{"bomb-push", "bomb-pass", "block-pass", "detonator"} {
		advancedItem(g, p, kind)
		advancedItem(g, p, kind)
	}
	if p.Abilities != (Abilities{true, true, true, true}) || len(g.items) != 0 {
		t.Fatal(p)
	}
	before := p.LifeSequence
	for range 6 {
		advancedItem(g, p, "extra-life")
	}
	if p.Lives != 5 || p.LifeSequence != before || p.InvincibleUntil != epoch.Add(time.Second).UnixMilli() {
		t.Fatal("life pickup changed protection or epoch")
	}
	lives := 3
	sequence := p.LifeSequence
	if !g.CurrentLife(p.ID, &lives, &sequence) {
		t.Fatal("life pickup rejected an in-flight release")
	}
	g.SetConnection(p.ID, false, false)
	advancedItem(g, p, "extra-life")
	if len(g.items) != 1 {
		t.Fatal("disconnected collection")
	}
	g.SetConnection(p.ID, true, false)
	restored := g.Started()
	if restored.Players[0].Abilities != p.Abilities || restored.Players[0].Lives != 5 {
		t.Fatal("resume lost upgrades")
	}
	p.Eliminated = true
	p.Lives = 0
	g.collectItems(epoch)
	if p.Lives != 0 || len(g.items) != 1 {
		t.Fatal("revived eliminated player")
	}
	fresh := openGame().Started().Players[0]
	if fresh.Abilities != (Abilities{}) || fresh.Lives != 3 {
		t.Fatal("abilities survived reset")
	}
}
func TestWeightedDrops(t *testing.T) {
	rules := defaultPowerups()
	counts := map[string]int{}
	// Find a seed for each of the 100 possible weighted draws and verify its bucket.
	for draw := 0; draw < 100; draw++ {
		var seed int64
		for ; rand.New(rand.NewSource(seed)).Intn(100) != draw; seed++ {
		}
		got := rules.choose(rand.New(rand.NewSource(seed)))
		counts[got]++
	}
	for _, entry := range rules.Weights {
		if counts[entry.Type] != entry.Weight {
			t.Fatal(counts)
		}
	}
	rules.Weights = []DropWeight{{"detonator", 1}}
	for seed := int64(0); seed < 10; seed++ {
		if rules.choose(rand.New(rand.NewSource(seed))) != "detonator" {
			t.Fatal("custom weight ignored")
		}
	}
	rules.Weights = []DropWeight{{"bomb", 0}}
	if rules.choose(rand.New(rand.NewSource(1))) != "" {
		t.Fatal("zero weights enabled a drop")
	}
}
func pushGame() (*Game, *Player, *Bomb) {
	g := openGame()
	p := g.players[0]
	p.X, p.Y, p.InputDirection, p.Held, p.BombPush = 3.5, 3.5, "right", true, true
	b := &Bomb{ID: "pushed", OwnerID: "1", Cell: Cell{4, 3}, ExplodeAt: epoch.Add(time.Second).UnixMilli(), Range: 3}
	g.bombs = []*Bomb{b}
	return g, p, b
}
func TestBombPushObstacles(t *testing.T) {
	for _, obstacle := range []string{"wall", "block", "bomb", "player", "disconnected-player", "none"} {
		t.Run(obstacle, func(t *testing.T) {
			g, p, b := pushGame()
			switch obstacle {
			case "wall":
				g.Arena.Tiles[3*Columns+5] = Wall
			case "block":
				g.Arena.Tiles[3*Columns+5] = Block
			case "bomb":
				g.bombs = append(g.bombs, &Bomb{ID: "other", Cell: Cell{5, 3}})
			case "player", "disconnected-player":
				g.players[1].X, g.players[1].Y = 5.1, 3.5
				g.players[1].Connected = obstacle == "player"
			}
			g.moveInterval(p, 100*time.Millisecond)
			if obstacle == "none" {
				if b.X != 5 || b.Y != 3 || p.X <= 3.5 {
					t.Fatal("push did not clear collision", p.X, b)
				}
				if b.OwnerID != "1" || b.Range != 3 || b.ExplodeAt != epoch.Add(time.Second).UnixMilli() || b.Passage != nil {
					t.Fatal("push changed bomb rules")
				}
				if e := g.TakeEvents(); len(e) != 1 || e[0].Event != "bomb.pushed" {
					t.Fatal(e)
				}
			} else if b.X != 4 || p.X > 3.5+epsilon {
				t.Fatal("invalid push", b, p.X)
			}
		})
	}
	g, p, b := pushGame()
	b.X = 13
	p.X = 12.5
	g.moveInterval(p, time.Second)
	if b.X != 13 || p.X > 12.5+epsilon {
		t.Fatal("pushed bomb outside arena")
	}
}
func TestPushIsAuthoritativeAndCanExplode(t *testing.T) {
	g, p, b := pushGame()
	p.BombPush = false
	g.moveInterval(p, 200*time.Millisecond)
	if b.X != 4 {
		t.Fatal("push without ability")
	}
	p.BombPush = true
	p.X = 3.5
	b.ExplodeAt = epoch.Add(Step).UnixMilli()
	g.players = append(g.players, &Player{Identity: Identity{ID: "2", Connected: true}, X: 4.5, Y: 2.5, Lives: 3,
		Abilities: Abilities{BombPush: true}, InputDirection: "down", Held: true, Speed: 3})
	g.Advance(epoch.Add(Step))
	if len(g.bombs) != 0 || len(g.flames) != 1 || g.flames[0].Tiles[0] != (Cell{5, 3}) {
		t.Fatal("push suppressed fuse")
	}
	// A separate simultaneous attempt resolves in registration order and leaves a valid grid.
	g, p, b = pushGame()
	p.X = 3.5
	other := g.players[1]
	other.X, other.Y, other.Held, other.InputDirection, other.BombPush = 4.5, 2.5, true, "down", true
	g.Advance(epoch.Add(200 * time.Millisecond))
	if g.Arena.Solid(b.X, b.Y) || b.X != 5 || b.Y != 3 {
		t.Fatal("competing pushes produced invalid position", b)
	}
	if !p.Moving {
		t.Fatal("pusher did not move")
	}
}
func TestPassAbilitiesAndBlockPlacement(t *testing.T) {
	g := openGame()
	p := g.players[0]
	p.X, p.Y, p.Held, p.InputDirection = 2.5, 3.5, true, "right"
	p.BombPass = true
	g.bombs = []*Bomb{{ID: "a", Cell: Cell{3, 3}}, {ID: "b", Cell: Cell{4, 3}}, {ID: "c", Cell: Cell{5, 3}}}
	g.moveInterval(p, time.Second)
	near(t, p.X, 5.5)
	g.Arena.Tiles[3*Columns+6] = Block
	g.moveInterval(p, 200*time.Millisecond)
	near(t, p.X, 5.5)
	p.BlockPass = true
	g.moveInterval(p, 250*time.Millisecond)
	if p.X < 6.1 {
		t.Fatal("block pass collision", p.X)
	}
	if code, _ := g.PlaceBomb(p.ID, epoch); code != "invalid_bomb_tile" {
		t.Fatal("placed inside block", code)
	}
	g.Arena.Tiles[3*Columns+7] = Wall
	g.moveInterval(p, time.Second)
	near(t, p.X, 6.5)
}

func TestPushAndPassTogether(t *testing.T) {
	g, p, b := pushGame()
	p.BombPass = true
	g.moveInterval(p, 100*time.Millisecond)
	if b.X != 5 {
		t.Fatal("Bomb Pass suppressed a valid push")
	}
	g, p, b = pushGame()
	p.BombPass = true
	g.Arena.Tiles[3*Columns+5] = Wall
	g.moveInterval(p, time.Second)
	if b.X != 4 || p.X < 4.5 || p.X > 4.5+epsilon {
		t.Fatal("blocked push did not allow Bomb Pass", b, p.X)
	}
}
func TestPassDoesNotGrantImmunity(t *testing.T) {
	for _, blockPass := range []bool{false, true} {
		g := openGame()
		p := g.players[0]
		p.X, p.Y, p.BombPass, p.BlockPass = 4.5, 3.5, !blockPass, blockPass
		if blockPass {
			g.Arena.Tiles[3*Columns+4] = Block
		}
		g.bombs = []*Bomb{{ID: "blast", OwnerID: "1", Cell: Cell{3, 3}, Range: 2, ExplodeAt: epoch.Add(Step).UnixMilli()}}
		g.Advance(epoch.Add(Step))
		if p.Lives != 2 || p.LifeSequence != 1 {
			t.Fatal("pass protected from damage")
		}
		if blockPass && g.Arena.Tiles[3*Columns+4] != Empty {
			t.Fatal("occupied block not destroyed")
		}
	}
}
func TestDetonatorOwnershipOrderAndFuse(t *testing.T) {
	g := openGame()
	p := g.players[0]
	if code, _ := g.Detonate(p.ID, epoch); code != "no_detonator" {
		t.Fatal(code)
	}
	// Every bomb keeps the two-second fuse; Detonator only allows triggering early.
	place(t, g, p.ID, epoch)
	normal := g.bombs[0]
	advancedItem(g, p, "detonator")
	p.BombCapacity = 3
	p.X = 4.5
	place(t, g, p.ID, epoch.Add(200*time.Millisecond))
	manual := g.bombs[1]
	if normal.Manual || normal.ExplodeAt != epoch.Add(2*time.Second).UnixMilli() || !manual.Manual ||
		manual.ExplodeAt != epoch.Add(200*time.Millisecond+2*time.Second).UnixMilli() {
		t.Fatal("placement fuse capture")
	}
	if code, _ := g.Detonate("1", epoch.Add(300*time.Millisecond)); code != "no_detonator" {
		t.Fatal(code)
	}
	if code, msg := g.Detonate(p.ID, epoch.Add(300*time.Millisecond)); code != "" {
		t.Fatal(code, msg)
	}
	if !normal.Triggered || manual.Triggered {
		t.Fatal("not oldest bomb")
	}
	g.Advance(epoch.Add(350 * time.Millisecond))
	if len(g.bombs) != 1 || g.bombs[0] != manual {
		t.Fatal("wrong bomb detonated")
	}
	if code, _ := g.Detonate(p.ID, epoch.Add(350*time.Millisecond)); code != "detonate_rate_limited" {
		t.Fatal(code)
	}
	// Without pressing E, a Detonator bomb explodes on its normal fuse.
	g.players[0].X = 8.5
	for now := epoch.Add(400 * time.Millisecond); now.Before(time.UnixMilli(manual.ExplodeAt)); now = now.Add(Step) {
		g.Advance(now)
	}
	if len(g.bombs) != 1 {
		t.Fatal("Detonator bomb exploded before its fuse")
	}
	g.Advance(time.UnixMilli(manual.ExplodeAt))
	if len(g.bombs) != 0 {
		t.Fatal("Detonator bomb ignored its normal fuse")
	}
}
func TestDetonatorBombCanExplodeBeforeItsFuse(t *testing.T) {
	g := openGame()
	p := g.players[0]
	advancedItem(g, p, "detonator")
	place(t, g, p.ID, epoch)
	bomb := g.bombs[0]
	if !bomb.Manual || bomb.ExplodeAt != epoch.Add(g.Config.Fuse).UnixMilli() {
		t.Fatal("Detonator bomb should use the normal fuse")
	}
	p.X = 8.5
	if code, msg := g.Detonate(p.ID, epoch.Add(500*time.Millisecond)); code != "" {
		t.Fatal(code, msg)
	}
	g.Advance(epoch.Add(550 * time.Millisecond))
	if len(g.bombs) != 0 || len(g.flames) != 1 {
		t.Fatal("early detonation did not explode the bomb")
	}
}
func TestDetonationValidationAndChain(t *testing.T) {
	for _, state := range []string{"eliminated", "disconnected", "respawning"} {
		g := openGame()
		p := g.players[0]
		p.Detonator = true
		switch state {
		case "eliminated":
			p.Eliminated = true
		case "disconnected":
			p.Connected = false
		case "respawning":
			p.Respawning = true
		}
		if code, _ := g.Detonate(p.ID, epoch); code == "" {
			t.Fatal(state)
		}
	}
	g := openGame()
	p := g.players[0]
	p.Detonator = true
	p.BombCapacity = 2
	p.X, p.Y = 3.5, 3.5
	place(t, g, p.ID, epoch)
	p.X = 5.5
	place(t, g, p.ID, epoch.Add(200*time.Millisecond))
	p.X = 8.5
	if code, _ := g.Detonate(p.ID, epoch.Add(300*time.Millisecond)); code != "" {
		t.Fatal(code)
	}
	g.Advance(epoch.Add(350 * time.Millisecond))
	if len(g.bombs) != 0 || len(g.flames) != 2 {
		t.Fatal("manual chain reaction failed")
	}
}

func TestDifferentAdvancedPickupsInOneStep(t *testing.T) {
	g := openGame()
	a, b := g.players[0], g.players[1]
	g.items = []Powerup{
		{ID: "push", Type: "bomb-push", Cell: Cell{int(a.X), int(a.Y)}},
		{ID: "life", Type: "extra-life", Cell: Cell{int(b.X), int(b.Y)}},
	}
	g.Advance(epoch.Add(Step))
	if !a.BombPush || b.Lives != 4 || len(g.items) != 0 {
		t.Fatal("simultaneous items were not independently awarded")
	}
	count := 0
	for _, event := range g.TakeEvents() {
		if event.Event == "powerup.collected" {
			count++
		}
	}
	if count != 2 {
		t.Fatal("duplicate or lost collection", count)
	}
}

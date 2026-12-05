package game

import (
	"testing"
	"time"
)

func TestRespawnHomeAndWait(t *testing.T) {
	g := openGame()
	p := g.players[0]
	p.X, p.Y = 4.5, 3.5
	p.Speed = 4
	input(t, g, 1, "right", true)
	g.flames = []Flame{{Tiles: []Cell{{4, 3}}, ExpiresAt: epoch.Add(time.Second).UnixMilli()}}
	ticks(g, 1)
	if p.X != p.home.X || p.Y != p.home.Y || p.Lives != 2 || p.Speed != 4 || p.Held || len(p.pending) > 0 {
		t.Fatal("first life reset", p)
	}
	for i := range g.Arena.Tiles {
		g.Arena.Tiles[i] = Wall
	}
	g.Arena.Tiles[Columns+1] = Empty
	g.flames = []Flame{{Tiles: []Cell{{1, 1}}, ExpiresAt: epoch.Add(5 * time.Second).UnixMilli()}}
	p.InvincibleUntil = 0
	ticks(g, 3)
	if !p.Respawning || p.Lives != 1 {
		t.Fatal("unsafe respawn or repeated damage")
	}
	if code, _ := g.PlaceBomb(p.ID, g.lastStep); code != "respawning" {
		t.Fatal(code)
	}
	if code, _ := g.Input(p.ID, Input{2, "down", true}, g.lastStep); code != "respawning" {
		t.Fatal(code)
	}
	g.Arena.Tiles[Columns+2] = Empty
	g.bombs = []*Bomb{{Cell: Cell{2, 1}, OwnerID: p.ID, Passage: []string{p.ID}, ExplodeAt: epoch.Add(time.Hour).UnixMilli()}}
	ticks(g, 1)
	if !p.Respawning {
		t.Fatal("spawned on owned bomb")
	}
	g.bombs = nil
	ticks(g, 1)
	if p.Respawning || p.X != 2.5 || p.Y != 1.5 || p.InvincibleUntil != g.lastStep.Add(g.Config.Invincibility).UnixMilli() {
		t.Fatal("delayed respawn", p)
	}
}

func TestWarningMatchesBlastAndUpdatesAfterBlockRemoval(t *testing.T) {
	g := openGame()
	p, q := g.players[0], g.players[1]
	p.X, p.Y, p.FlameRange = 3.5, 3.5, 5
	q.X, q.Y = 5.5, 5.5
	g.Arena.Tiles[3*Columns+5] = Block
	g.Arena.Tiles[3*Columns+2] = Wall
	place(t, g, p.ID, epoch)
	place(t, g, q.ID, epoch)
	if got := g.Snapshot().Bombs[0].Reach; got != [4]int{2, 5, 0, 2} {
		t.Fatal("initial projection", got)
	}
	g.bombs[1].ExplodeAt = epoch.Add(Step).UnixMilli()
	ticks(g, 1)
	if len(g.bombs) != 1 || g.bombs[0].Reach[3] != 5 {
		t.Fatal("warning did not extend")
	}
	reach := g.bombs[0].Reach
	g.bombs[0].ExplodeAt = g.lastStep.Add(Step).UnixMilli()
	ticks(g, 1)
	f := g.flames[len(g.flames)-1]
	if len(f.Tiles) != 1+reach[0]+reach[1]+reach[2]+reach[3] || len(g.Snapshot().Bombs) != 0 {
		t.Fatal("detonation disagrees with projection")
	}
}

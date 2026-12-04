package game

import (
	"fmt"
	"math"
	"time"
)

type Config struct {
	Powerups          PowerupConfig
	Fuse              time.Duration
	FlameDuration     time.Duration
	Invincibility     time.Duration
	Capacity          int
	Range             int
	Lives             int
	DetonatorLifetime time.Duration
}

func DefaultConfig() Config {
	return Config{Powerups: defaultPowerups(), Fuse: 2 * time.Second, FlameDuration: 400 * time.Millisecond, Invincibility: 1250 * time.Millisecond, Capacity: 1, Range: 2, Lives: 3, DetonatorLifetime: DefaultDetonatorLifetime}
}

type Cell struct {
	X int `json:"x"`
	Y int `json:"y"`
}

type Bomb struct {
	Reach   [4]int `json:"reach"`
	ID      string `json:"id"`
	OwnerID string `json:"ownerId"`
	Cell
	ExplodeAt    int64 `json:"explodeAt"`
	Range        int   `json:"range"`
	OwnerPassage bool  `json:"ownerPassage"`
	Manual       bool  `json:"manual"`
	Triggered    bool  `json:"triggered"`
}

func (g *Game) entityID(kind string) string {
	g.nextEntity++
	return fmt.Sprintf("%s/%s/%d", g.ID, kind, g.nextEntity)
}

func (g *Game) PlaceBomb(id string, now time.Time) (string, string) {
	if g.result != nil {
		return "match_ended", "This match has ended."
	}
	p := g.find(id)
	if p == nil || !p.Connected || p.PermanentlyDisconnected {
		return "not_in_match", "You are not connected to this match."
	}
	if p.Respawning {
		return "respawning", "Waiting for a safe spawn."
	}
	if p.Eliminated {
		return "spectator", "Spectators cannot place bombs."
	}
	if !p.lastBombRequest.IsZero() && now.Sub(p.lastBombRequest) < 100*time.Millisecond {
		return "bomb_rate_limited", "Please wait before requesting another bomb."
	}
	p.lastBombRequest = now
	cell := Cell{int(math.Floor(p.X)), int(math.Floor(p.Y))}
	if g.Arena.Solid(cell.X, cell.Y) {
		return "invalid_bomb_tile", "Bombs require an empty tile."
	}
	count := 0
	for _, bomb := range g.bombs {
		if bomb.Cell == cell {
			return "bomb_tile_occupied", "A bomb already occupies this tile."
		}
		if bomb.OwnerID == id {
			count++
		}
	}
	if count >= p.BombCapacity {
		return "bomb_capacity", "Your active bomb capacity is reached."
	}
	bomb := &Bomb{ID: g.entityID("bomb"), OwnerID: id, Cell: cell, ExplodeAt: now.Add(g.Config.Fuse).UnixMilli(), Range: p.FlameRange, OwnerPassage: true}
	if p.Detonator {
		bomb.Manual = true
		bomb.ExplodeAt = now.Add(g.Config.DetonatorLifetime).UnixMilli()
	}
	g.bombs = append(g.bombs, bomb)
	g.refreshBlastReach()
	g.stateSequence++
	p.Stats.BombsPlaced++
	g.emit("bomb.placed", *bomb, now)
	return "", ""
}

func intersects(p *Player, cell Cell) bool {
	return p.X+HalfSize > float64(cell.X)+epsilon && p.X-HalfSize < float64(cell.X+1)-epsilon &&
		p.Y+HalfSize > float64(cell.Y)+epsilon && p.Y-HalfSize < float64(cell.Y+1)-epsilon
}

func (g *Game) revokePassage() {
	for _, bomb := range g.bombs {
		if p := g.find(bomb.OwnerID); p == nil || p.Eliminated || !intersects(p, bomb.Cell) {
			bomb.OwnerPassage = false
		}
	}
}

func (g *Game) solidFor(p *Player, x, y int) bool {
	if x < 0 || y < 0 || x >= g.Arena.Columns || y >= g.Arena.Rows {
		return true
	}
	tile := g.Arena.Tiles[y*g.Arena.Columns+x]
	if tile == Wall || (tile == Block && !p.BlockPass) {
		return true
	}
	if p.BombPass {
		return false
	}
	for _, bomb := range g.bombs {
		if bomb.X == x && bomb.Y == y && !(bomb.OwnerID == p.ID && bomb.OwnerPassage) {
			return true
		}
	}
	return false
}

func (g *Game) fitsPlayer(p *Player, x, y float64) bool {
	for row := int(math.Floor(y - HalfSize + epsilon)); row <= int(math.Floor(y+HalfSize-epsilon)); row++ {
		for col := int(math.Floor(x - HalfSize + epsilon)); col <= int(math.Floor(x+HalfSize-epsilon)); col++ {
			if g.solidFor(p, col, row) {
				return false
			}
		}
	}
	return true
}

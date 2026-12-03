package game

import (
	"math/rand"
	"time"
)

type PowerupConfig struct {
	DropChance                    float64
	BombIncrement, FlameIncrement int
	SpeedIncrement                float64
	Limits                        UpgradeLimits
}

func defaultPowerups() PowerupConfig {
	return PowerupConfig{DropChance: .30, BombIncrement: 1, FlameIncrement: 1, SpeedIncrement: .5, Limits: UpgradeLimits{Bomb: 5, Flame: 6, Speed: 5}}
}

type UpgradeLimits struct {
	Bomb  int     `json:"bomb"`
	Flame int     `json:"flame"`
	Speed float64 `json:"speed"`
}

var dropTypes = [...]string{"bomb", "flame", "speed"}

type Powerup struct {
	ID   string `json:"id"`
	Type string `json:"type"`
	Cell
	ActiveAt int64 `json:"activeAt"`
}

func (g *Game) reveal(cell Cell, now time.Time) {
	if g.dropRNG.Float64() >= g.Config.Powerups.DropChance {
		return
	}
	item := Powerup{ID: g.entityID("powerup"), Type: dropTypes[g.dropRNG.Intn(len(dropTypes))], Cell: cell, ActiveAt: now.Add(g.Config.FlameDuration).UnixMilli()}
	g.items = append(g.items, item)
	g.emit("powerup.spawned", item, now)
}

func newDropRNG(seed int64) *rand.Rand { return rand.New(rand.NewSource(seed ^ 0x4d34)) }

// Resolve existing items against the complete blast wave before revealing drops.
func (g *Game) burnItems(flames []Flame, now time.Time) {
	if len(g.items) == 0 {
		return
	}
	hit := make(map[Cell]bool)
	for _, flame := range flames {
		for _, cell := range flame.Tiles {
			hit[cell] = true
		}
	}
	kept := g.items[:0]
	for _, item := range g.items {
		if hit[item.Cell] {
			g.emit("powerup.destroyed", item, now)
		} else {
			kept = append(kept, item)
		}
	}
	g.items = kept
}

func (g *Game) collectItems(now time.Time) {
	kept := g.items[:0]
	for _, item := range g.items {
		var collector *Player
		if now.UnixMilli() >= item.ActiveAt {
			for _, p := range g.players {
				if p.Connected && !p.PermanentlyDisconnected && !p.Respawning && !p.Eliminated && int(p.X) == item.X && int(p.Y) == item.Y {
					collector = p
					break
				}
			}
		}
		if collector == nil {
			kept = append(kept, item)
			continue
		}
		p := collector
		rules := g.Config.Powerups
		switch item.Type {
		case "bomb":
			p.BombCapacity = min(rules.Limits.Bomb, p.BombCapacity+rules.BombIncrement)
		case "flame":
			p.FlameRange = min(rules.Limits.Flame, p.FlameRange+rules.FlameIncrement)
		case "speed":
			p.Speed = min(rules.Limits.Speed, p.Speed+rules.SpeedIncrement)
		}
		g.emit("powerup.collected", struct {
			Powerup
			PlayerID     string  `json:"playerId"`
			BombCapacity int     `json:"bombCapacity"`
			FlameRange   int     `json:"flameRange"`
			Speed        float64 `json:"speed"`
		}{item, p.ID, p.BombCapacity, p.FlameRange, p.Speed}, now)
	}
	g.items = kept
}

package game

import (
	"math"
	"time"
)

type difficultyRules struct {
	think, bombInterval time.Duration
	margin              int64 // Extra escape time, in milliseconds.
	pickupBonus         int
}

var botLevels = map[string]difficultyRules{
	"easy":   {450 * time.Millisecond, 4 * time.Second, 80, 6},
	"normal": {250 * time.Millisecond, 2 * time.Second, 150, 14},
	"hard":   {150 * time.Millisecond, 1200 * time.Millisecond, 220, 22},
}

type botBrain struct {
	player              *Player
	difficulty          string
	rules               difficultyRules
	nextThink, nextBomb time.Time
	target              Cell
	walking             bool
	decision            string
}

func NewAIMatch(id, theme string, humans []Identity, now time.Time, seed int64, mode, difficulty string) *Game {
	rules, ok := botLevels[difficulty]
	if !ok || !(mode == "solo" && len(humans) == 1 || mode == "coop" && len(humans) >= 2 && len(humans) <= 3) {
		panic("invalid AI match configuration")
	}
	roster := append([]Identity(nil), humans...)
	roster = append(roster, Identity{ID: id + "/ai", Nickname: "Relay [AI]", SkinID: "relay", Connected: true})
	g := New(id, theme, roster, now, seed)
	g.mode = mode
	for _, p := range g.players {
		p.Team = "humans"
	}
	bot := g.players[len(humans)]
	bot.AI = true
	bot.Team = "ai"
	g.brain = &botBrain{player: bot, difficulty: difficulty, rules: rules}
	return g
}

func tileOf(p *Player) Cell  { return Cell{int(p.X), int(p.Y)} }
func distance(a, b Cell) int { return int(math.Abs(float64(a.X-b.X)) + math.Abs(float64(a.Y-b.Y))) }

func (g *Game) driveBot(now time.Time) {
	b := g.brain
	p := b.player
	if p.Eliminated || p.Respawning {
		b.walking = false
		return
	}
	cell := tileOf(p)
	// Finish each edge near its tile center so perpendicular turns are reachable.
	if b.walking && (distance(cell, b.target) > 1 || math.Abs(float64(b.target.X)+.5-p.X) <= .13 && math.Abs(float64(b.target.Y)+.5-p.Y) <= .13) {
		b.walking = false
	}
	if !now.Before(b.nextThink) {
		b.nextThink = now.Add(b.rules.think)
		hazard := g.danger(now, nil)
		if !b.walking || hazard[cell.Y*Columns+cell.X].end > 0 || hazard[b.target.Y*Columns+b.target.X].end > 0 || g.solidFor(p, b.target.X, b.target.Y) {
			target, action := g.planBot(now, hazard, !now.Before(b.nextBomb))
			if action == "bomb" && !now.Before(b.nextBomb) {
				test := Bomb{Cell: cell, Range: p.FlameRange, OwnerID: p.ID, ExplodeAt: now.Add(g.Config.Fuse).UnixMilli()}
				if p.Detonator {
					test.ExplodeAt = now.Add(g.Config.DetonatorLifetime).UnixMilli()
				}
				escape, choice := g.planBot(now, g.danger(now, &test), false)
				if choice != "escape" {
					target, action = g.planBot(now, hazard, false)
				} else {
					if code, _ := g.PlaceBomb(p.ID, now); code == "" {
						b.nextBomb = now.Add(b.rules.bombInterval)
						target, action = escape, choice
					}
				}
			}
			// Keep the current edge until centered when the escape route continues forward.
			if !b.walking || cell != b.target || action == "escape" && target != cell && distance(target, b.target) == 1 && !p.Moving {
				b.target, b.walking, b.decision = target, target != cell, action
			}
		}
		if p.Detonator {
			g.triggerSafeBomb(now, p)
		}
	}
	dir := p.Direction
	if b.walking {
		dx, dy := float64(b.target.X)+.5-p.X, float64(b.target.Y)+.5-p.Y
		if math.Abs(dx) > math.Abs(dy) {
			dir = "right"
			if dx < 0 {
				dir = "left"
			}
		} else {
			dir = "down"
			if dy < 0 {
				dir = "up"
			}
		}
	}
	if p.Held != b.walking || b.walking && p.InputDirection != dir {
		g.Input(p.ID, Input{Sequence: p.Sequence + 1, Direction: dir, Moving: b.walking}, now)
	}
}

// Preview the oldest bomb and its chains without changing the live fuse.
func (g *Game) triggerSafeBomb(now time.Time, p *Player) {
	for i, bomb := range g.bombs {
		if bomb.OwnerID != p.ID || bomb.Triggered {
			continue
		}
		triggered := *bomb
		triggered.Triggered = true
		world := *g
		world.bombs = append([]*Bomb(nil), g.bombs...)
		world.bombs[i] = &triggered
		for i, h := range world.danger(now, nil) {
			if h.end > 0 && h.begin <= now.UnixMilli() && intersects(p, Cell{i % Columns, i / Columns}) {
				return
			}
		}
		g.Detonate(p.ID, now)
		return
	}
}

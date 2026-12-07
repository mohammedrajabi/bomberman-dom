package game

import (
	"math"
	"time"
)

const escapeSlack = 450 * time.Millisecond

type difficultyRules struct {
	think, bombInterval time.Duration
	margin              int64 // Extra escape time, in milliseconds.
	pickupBonus         int
	// trap: simulate the rival's escape and go for bombs that leave none
	// to a player who needs react to notice the bomb and start moving.
	trap  bool
	react time.Duration
}

var botLevels = map[string]difficultyRules{
	"easy":   {450 * time.Millisecond, 4 * time.Second, 80, 6, false, 0},
	"normal": {250 * time.Millisecond, 2 * time.Second, 150, 14, false, 0},
	"hard":   {120 * time.Millisecond, 700 * time.Millisecond, 60, 22, true, 250 * time.Millisecond},
}

type botBrain struct {
	player              *Player
	difficulty          string
	rules               difficultyRules
	nextThink, nextBomb time.Time
	target              Cell
	walking             bool
	decision            string
	// hunt holds route costs to the nearest rival, refreshed every think.
	hunt *[Rows * Columns]int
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

func tileOf(p *Player) Cell { return Cell{int(p.X), int(p.Y)} }

// covered lists every tile the one-tile body overlaps: one when centered, two
// or four while between tiles. Blasts hit any of them.
func covered(p *Player) []Cell {
	var cells []Cell
	for y := int(math.Floor(p.Y - HalfSize + epsilon)); y <= int(math.Floor(p.Y+HalfSize-epsilon)); y++ {
		for x := int(math.Floor(p.X - HalfSize + epsilon)); x <= int(math.Floor(p.X+HalfSize-epsilon)); x++ {
			cells = append(cells, Cell{x, y})
		}
	}
	return cells
}

func (d *dangerGrid) touches(cells []Cell) bool {
	for _, c := range cells {
		if d[c.Y*Columns+c.X].end > 0 {
			return true
		}
	}
	return false
}
func distance(a, b Cell) int { return int(math.Abs(float64(a.X-b.X)) + math.Abs(float64(a.Y-b.Y))) }

// offCenter is the Manhattan distance from the body to its own tile center.
func offCenter(p *Player) float64 {
	c := tileOf(p)
	return math.Abs(float64(c.X)+.5-p.X) + math.Abs(float64(c.Y)+.5-p.Y)
}


func (g *Game) driveBot(now time.Time) {
	b := g.brain
	p := b.player
	if p.Eliminated || p.Respawning {
		b.walking = false
		return
	}
	cell := tileOf(p)
	// An edge ends only on the exact tile center. Stopping short leaves the
	// body overlapping the previous tile, which blasts still reach.
	if b.walking && (distance(cell, b.target) > 1 || math.Abs(float64(b.target.X)+.5-p.X) <= .01 && math.Abs(float64(b.target.Y)+.5-p.Y) <= .01) {
		b.walking = false
	}
	if !now.Before(b.nextThink) {
		b.nextThink = now.Add(b.rules.think)
		hazard := g.danger(now, nil)
		b.hunt = g.huntMap()
		if !b.walking || hazard.touches(covered(p)) || hazard[b.target.Y*Columns+b.target.X].end > 0 || g.solidFor(p, b.target.X, b.target.Y) {
			// Bombs land on the floor tile, so only bomb from a tile center.
			ready := !now.Before(b.nextBomb) && offCenter(p) <= .05
			target, action := g.planBot(now, hazard, ready)
			if action == "bomb" && ready {
				// Plan the escape against a shortened fuse: turns and think delays
				// cost time that the tile-by-tile estimate does not include.
				test := Bomb{Cell: cell, Range: p.FlameRange, OwnerID: p.ID, ExplodeAt: now.Add(g.Config.Fuse - escapeSlack).UnixMilli()}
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
			b.target, b.decision = target, action
			b.walking = target != cell || offCenter(p) > .01
		}
		if p.Detonator {
			g.triggerSafeBomb(now, p)
		}
	}
	dir := p.Direction
	remaining := 0.0
	if b.walking {
		dx, dy := float64(b.target.X)+.5-p.X, float64(b.target.Y)+.5-p.Y
		remaining = math.Abs(dx) + math.Abs(dy)
		// Line up on the target's lane before turning into it: a turn needs
		// the body near the lane center, or the move is blocked by a corner.
		horizontalMove := math.Abs(dx) > math.Abs(dy)
		if b.target.X == cell.X && math.Abs(dx) > .1 {
			horizontalMove = true
		} else if b.target.Y == cell.Y && math.Abs(dy) > .1 {
			horizontalMove = false
		}
		if horizontalMove {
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
	// Release inside the coming step, exactly when the center is reached.
	if b.walking && remaining <= p.Speed*Step.Seconds() {
		at := now.Add(time.Duration(remaining / p.Speed * float64(time.Second)))
		g.Input(p.ID, Input{Sequence: p.Sequence + 1, Direction: dir, Moving: false}, at)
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

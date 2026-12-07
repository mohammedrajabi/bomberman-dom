package game

import (
	"math"
	"time"
)

// Merge overlapping threats conservatively. End is zero for unthreatened tiles.
type threat struct{ begin, end int64 }
type dangerGrid [Rows * Columns]threat

func (d *dangerGrid) mark(c Cell, start, end int64) {
	h := &d[c.Y*Columns+c.X]
	if h.end == 0 || h.begin > start {
		h.begin = start
	}
	h.end = max(h.end, end)
}
func (g *Game) danger(now time.Time, hypothetical *Bomb) dangerGrid {
	world := *g
	if hypothetical != nil {
		world.bombs = append(append([]*Bomb(nil), g.bombs...), hypothetical)
	}
	var grid dangerGrid
	for _, f := range g.flames {
		for _, c := range f.Tiles {
			if f.ExpiresAt > now.UnixMilli() {
				grid.mark(c, now.UnixMilli(), f.ExpiresAt)
			}
		}
	}
	// Tiles about to be walled over stay dangerous for good.
	if g.clock != nil {
		limit := now.Add(closingMargin).UnixMilli()
		for _, closing := range g.clock.Closing[g.nextClosing:] {
			if closing.At > limit {
				break
			}
			grid.mark(closing.Cell, now.UnixMilli(), math.MaxInt64)
		}
	}
	// Reuse the engine's blast geometry, including first struck blocks and bombs.
	windows := make([]threat, len(world.bombs))
	var bombIndex [Rows * Columns]int // index + 1, zero means empty
	tiles := make([][]Cell, len(windows))
	for i, b := range world.bombs {
		windows[i] = threat{b.ExplodeAt, b.ExplodeAt}
		bombIndex[b.Y*Columns+b.X] = i + 1
		if b.Triggered || grid[b.Y*Columns+b.X].end > 0 {
			windows[i] = threat{now.UnixMilli(), now.UnixMilli()}
		} else if b.Manual && b.OwnerID != g.brain.player.ID {
			windows[i].begin = now.UnixMilli()
		}
		tiles[i] = append(tiles[i], b.Cell)
		reach := world.blastReach(b)
		for k, v := range blastDirections {
			for n := 1; n <= reach[k]; n++ {
				tiles[i] = append(tiles[i], Cell{b.X + v.X*n, b.Y + v.Y*n})
			}
		}
	}
	for pass := 0; pass < len(windows); pass++ {
		changed := false
		for i, cells := range tiles {
			for _, c := range cells {
				index := bombIndex[c.Y*Columns+c.X]
				if index == 0 {
					continue
				}
				dest := &windows[index-1]
				// A chain can trigger as early as the source, and is guaranteed
				// to trigger no later than the first of the two deadlines.
				merged := threat{min(dest.begin, windows[i].begin), min(dest.end, windows[i].end)}
				if merged != *dest {
					*dest = merged
					changed = true
				}
			}
		}
		if !changed {
			break
		}
	}
	for i, cells := range tiles {
		end := windows[i].end + g.Config.FlameDuration.Milliseconds()
		for _, c := range cells {
			grid.mark(c, windows[i].begin, end)
		}
	}
	return grid
}

// BFS records only the first move and distance for each reachable tile.
func (g *Game) planBot(now time.Time, h dangerGrid, canBomb bool) (Cell, string) {
	b := g.brain
	p := b.player
	start := tileOf(p)
	escape := h[start.Y*Columns+start.X].end > now.UnixMilli()
	type node struct {
		c, first Cell
		steps    int
	}
	var queue [Rows * Columns]node
	var seen [Rows * Columns]bool
	queue[0] = node{start, start, 0}
	seen[start.Y*Columns+start.X] = true
	best, score, action := start, -100000, "wait"
	for head, tail := 0, 1; head < tail; head++ {
		n := queue[head]
		danger := h[n.c.Y*Columns+n.c.X]
		if escape && danger.end == 0 {
			return n.first, "escape"
		}
		if !escape && danger.end == 0 {
			value, fire, attack := g.positionValue(n.c)
			value -= n.steps
			if n.steps == 0 {
				if canBomb && attack {
					return start, "bomb"
				}
				if !canBomb && fire {
					value -= 20
					fire = false
				}
			}
			if value > score {
				best, score, action = n.first, value, "approach"
				if fire && n.steps == 0 {
					action = "bomb"
				}
			}
		}
		for _, d := range blastDirections {
			c := Cell{n.c.X + d.X, n.c.Y + d.Y}
			if g.solidFor(p, c.X, c.Y) {
				// Plan a push only as the next physical move. Recheck the new
				// bomb position before committing to another edge.
				push := n.steps == 0 && p.BombPush && g.bombAt(c) != nil && g.canPushInto(Cell{c.X + d.X, c.Y + d.Y})
				if !push {
					continue
				}
			}
			idx := c.Y*Columns + c.X
			if seen[idx] {
				continue
			}
			arrival := now.UnixMilli() + int64(float64(n.steps+1)*1000/p.Speed)
			next := h[idx]
			if next.end > arrival && next.begin <= arrival+b.rules.margin {
				continue
			}
			if !escape && next.end != 0 {
				continue
			}
			// Account for the time the body still overlaps the source tile while leaving.
			if danger.end >= arrival && danger.begin <= arrival+b.rules.margin && n.steps > 0 {
				continue
			}
			first := n.first
			if n.steps == 0 {
				first = c
			}
			seen[idx] = true
			queue[tail] = node{c, first, n.steps + 1}
			tail++
		}
	}
	return best, action
}

// Score reachable positions by distance, pickups and the current blast geometry.
func (g *Game) positionValue(c Cell) (value int, fire, attack bool) {
	nearest := Rows + Columns
	for _, p := range g.players {
		if !p.AI && !p.Eliminated {
			nearest = min(nearest, distance(c, tileOf(p)))
		}
	}
	value = -3 * nearest
	for _, item := range g.items {
		if item.Cell == c {
			value += g.brain.rules.pickupBonus
		}
	}
	if g.Arena.Solid(c.X, c.Y) || g.bombAt(c) != nil {
		return
	}
	reach := g.blastReach(&Bomb{Cell: c, Range: g.brain.player.FlameRange})
	for i, d := range blastDirections {
		last := Cell{c.X + d.X*reach[i], c.Y + d.Y*reach[i]}
		if g.Arena.Tiles[last.Y*Columns+last.X] == Block {
			fire = true
		}
	}
	for _, p := range g.players {
		if p.AI || p.Eliminated {
			continue
		}
		dx, dy := int(p.X)-c.X, int(p.Y)-c.Y
		if dx == 0 && dy >= -reach[0] && dy <= reach[1] || dy == 0 && dx >= -reach[2] && dx <= reach[3] {
			fire, attack = true, true
			value += 12
		}
	}
	if fire {
		value += 5
	}
	return
}

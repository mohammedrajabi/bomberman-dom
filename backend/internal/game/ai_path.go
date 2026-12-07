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
	// Tiles about to be walled over stay dangerous for good. Looking a whole
	// bomb cycle ahead keeps the bot from escaping to a tile that closes
	// before its blast clears; the tile stays walkable until margin before.
	// They are marked after the bombs: a closing wall removes a bomb instead
	// of setting it off.
	if g.clock != nil {
		limit := now.Add(closingMargin + g.Config.Fuse + g.Config.FlameDuration).UnixMilli()
		for _, closing := range g.clock.Closing[g.nextClosing:] {
			if closing.At > limit {
				break
			}
			grid.mark(closing.Cell, max(now.UnixMilli(), closing.At-closingMargin.Milliseconds()), math.MaxInt64)
		}
	}
	return grid
}

// BFS records only the first move and distance for each reachable tile.
func (g *Game) planBot(now time.Time, h dangerGrid, canBomb bool) (Cell, string) {
	b := g.brain
	p := b.player
	start := tileOf(p)
	escape := false
	for _, c := range covered(p) {
		escape = escape || h[c.Y*Columns+c.X].end > now.UnixMilli()
	}
	type node struct {
		c, first Cell
		steps    int
		dist     float64 // Tiles the body travels to this center.
	}
	var queue [Rows * Columns]node
	var seen [Rows * Columns]bool
	queue[0] = node{start, start, 0, offCenter(p)}
	seen[start.Y*Columns+start.X] = true
	best, score, action := start, -100000, "wait"
	for head, tail := 0, 1; head < tail; head++ {
		n := queue[head]
		danger := h[n.c.Y*Columns+n.c.X]
		if escape && danger.end == 0 {
			return n.first, "escape"
		}
		if !escape && danger.end == 0 {
			value, fire, attack := g.positionValue(n.c, now)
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
		for _, d := range b.order(p) {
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
			dist := travel(p, n.steps, n.dist, c)
			arrival := now.UnixMilli() + int64(dist*1000/p.Speed)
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
			queue[tail] = node{c, first, n.steps + 1, dist}
			tail++
		}
	}
	return best, action
}

// order explores the current heading first, so equal routes keep going
// forward instead of flipping direction between thinks.
func (b *botBrain) order(p *Player) [4]Cell {
	dirs := blastDirections
	for i, name := range [...]string{"up", "down", "left", "right"} {
		if name == p.InputDirection {
			dirs[0], dirs[i] = dirs[i], dirs[0]
		}
	}
	return dirs
}

// travel is the path length to c's center. The first move is measured from
// the body itself: part-way along an edge, the way ahead is shorter than a
// tile and the way back longer.
func travel(p *Player, steps int, dist float64, c Cell) float64 {
	if steps == 0 {
		return math.Abs(float64(c.X)+.5-p.X) + math.Abs(float64(c.Y)+.5-p.Y)
	}
	return dist + 1
}

// canEscape reports whether p could still reach a safe tile through h when it
// starts moving react late: a bomb that leaves no escape is a sure kill. The
// new bomb is not on the board yet, but blocks p like any other bomb.
func (g *Game) canEscape(p *Player, h dangerGrid, now time.Time, react time.Duration, bomb Cell) bool {
	start := tileOf(p)
	type node struct {
		c     Cell
		steps int
		dist  float64
	}
	var queue [Rows * Columns]node
	var seen [Rows * Columns]bool
	queue[0] = node{start, 0, offCenter(p)}
	seen[start.Y*Columns+start.X] = true
	for head, tail := 0, 1; head < tail; head++ {
		n := queue[head]
		here := h[n.c.Y*Columns+n.c.X]
		if here.end == 0 {
			return true
		}
		for _, d := range blastDirections {
			c := Cell{n.c.X + d.X, n.c.Y + d.Y}
			idx := c.Y*Columns + c.X
			if seen[idx] || c == bomb || g.solidFor(p, c.X, c.Y) {
				continue
			}
			dist := travel(p, n.steps, n.dist, c)
			arrival := now.Add(react).UnixMilli() + int64(dist*1000/p.Speed)
			next := h[idx]
			// Blocked if the tile burns on arrival, or the body is still
			// leaving a tile that burns.
			if next.end > arrival && next.begin <= arrival || n.steps > 0 && here.end >= arrival && here.begin <= arrival {
				continue
			}
			seen[idx] = true
			queue[tail] = node{c, n.steps + 1, dist}
			tail++
		}
	}
	return false
}

// huntMap is the route cost from every tile to the nearest rival. Blocks cost
// extra (they must be bombed first) instead of hiding the rival behind them,
// so the bot follows real routes and blasts through what is in the way.
func (g *Game) huntMap() *[Rows * Columns]int {
	const unreached = 1 << 20
	var cost [Rows * Columns]int
	var done [Rows * Columns]bool
	for i := range cost {
		cost[i] = unreached
	}
	for _, p := range g.players {
		if !p.AI && !p.Eliminated && !p.Respawning {
			c := tileOf(p)
			cost[c.Y*Columns+c.X] = 0
		}
	}
	bot := g.brain.player
	for {
		at := -1
		for i := range cost {
			if !done[i] && cost[i] < unreached && (at < 0 || cost[i] < cost[at]) {
				at = i
			}
		}
		if at < 0 {
			return &cost
		}
		done[at] = true
		for _, d := range blastDirections {
			x, y := at%Columns+d.X, at/Columns+d.Y
			if x < 0 || y < 0 || x >= Columns || y >= Rows {
				continue
			}
			step := 1
			switch tile := g.Arena.Tiles[y*Columns+x]; {
			case tile == Wall:
				continue
			case tile == Block && !bot.BlockPass:
				step = 4
			case g.bombAt(Cell{x, y}) != nil:
				step = 2
			}
			if next := cost[at] + step; next < cost[y*Columns+x] {
				cost[y*Columns+x] = next
			}
		}
	}
}

// Score reachable positions by distance, pickups and the current blast geometry.
func (g *Game) positionValue(c Cell, now time.Time) (value int, fire, attack bool) {
	gap := Rows + Columns
	if hunt := g.brain.hunt; hunt != nil {
		gap = min(gap, hunt[c.Y*Columns+c.X])
	} else {
		for _, p := range g.players {
			if !p.AI && !p.Eliminated {
				gap = min(gap, distance(c, tileOf(p)))
			}
		}
	}
	value = -3 * gap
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
		if p.AI || p.Eliminated || p.Respawning {
			continue
		}
		at := tileOf(p)
		dx, dy := at.X-c.X, at.Y-c.Y
		inLine := dx == 0 && dy >= -reach[0] && dy <= reach[1] || dy == 0 && dx >= -reach[2] && dx <= reach[3]
		if inLine {
			fire, attack = true, true
			value += 12
		}
		// Hard also looks for cut-off bombs: out of line, but sealing the
		// only way out of a blast the rival is already fleeing.
		if g.brain.rules.trap && (inLine || distance(c, at) <= g.brain.player.FlameRange+2) {
			bot := g.brain.player
			test := Bomb{Cell: c, Range: bot.FlameRange, OwnerID: bot.ID, ExplodeAt: now.Add(g.Config.Fuse).UnixMilli()}
			if !g.canEscape(p, g.danger(now, &test), now, g.brain.rules.react, c) {
				fire, attack = true, true
				value += 60
			}
		}
	}
	if fire {
		value += 5
	}
	return
}

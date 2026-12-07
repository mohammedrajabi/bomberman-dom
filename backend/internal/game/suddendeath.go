package game

import "time"

// Matches last MatchDuration. From SuddenDeath onward, walls drop one tile at a
// time in a clockwise spiral from the outer ring inward, leaving the center
// rings open for a final showdown. A player under a landing wall is eliminated.
const (
	MatchDuration = 150 * time.Second
	SuddenDeath   = 90 * time.Second
	// The announcement gets a head start: the first wall lands this much later.
	suddenGrace = 3 * time.Second
	// The last wall lands this long before time runs out.
	showdown = 5 * time.Second
	// Spiral rings 0..closedRings-1 close; the 5x3 center stays open.
	closedRings = 4
	// Respawns and the AI avoid tiles that close within this window.
	closingMargin = 2 * time.Second
)

type Closing struct {
	Cell
	At int64 `json:"at"`
}

// MatchClock is sent once with game.started; every client schedules the same
// warnings from it, while snapshots and events stay authoritative.
type MatchClock struct {
	EndsAt        int64     `json:"endsAt"`
	SuddenDeathAt int64     `json:"suddenDeathAt"`
	Closing       []Closing `json:"closing"`
}

// spiral lists the tiles of rings 0..closedRings-1, outermost first, each ring
// clockwise from its top-left corner. Fixed pillars are already walls.
func spiral() []Cell {
	var cells []Cell
	for ring := range closedRings {
		left, top, right, bottom := 1+ring, 1+ring, Columns-2-ring, Rows-2-ring
		var path []Cell
		for x := left; x <= right; x++ {
			path = append(path, Cell{x, top})
		}
		for y := top + 1; y <= bottom; y++ {
			path = append(path, Cell{right, y})
		}
		for x := right - 1; x >= left && bottom > top; x-- {
			path = append(path, Cell{x, bottom})
		}
		for y := bottom - 1; y > top && left < right; y-- {
			path = append(path, Cell{left, y})
		}
		for _, c := range path {
			if c.X%2 != 0 || c.Y%2 != 0 {
				cells = append(cells, c)
			}
		}
	}
	return cells
}

func newClock(started time.Time, config Config) *MatchClock {
	if config.MatchDuration <= 0 {
		return nil
	}
	clock := &MatchClock{EndsAt: started.Add(config.MatchDuration).UnixMilli(), Closing: []Closing{}}
	if config.SuddenDeath <= 0 || config.SuddenDeath >= config.MatchDuration {
		return clock
	}
	clock.SuddenDeathAt = started.Add(config.SuddenDeath).UnixMilli()
	start := started.Add(config.SuddenDeath + suddenGrace)
	cells := spiral()
	span := max(config.MatchDuration-config.SuddenDeath-suddenGrace-showdown, time.Second)
	gap := span / time.Duration(len(cells))
	for i, c := range cells {
		clock.Closing = append(clock.Closing, Closing{c, start.Add(time.Duration(i) * gap).UnixMilli()})
	}
	return clock
}

// closingSoon reports whether c is scheduled to close before now+margin.
func (g *Game) closingSoon(c Cell, now time.Time, margin time.Duration) bool {
	if g.clock == nil {
		return false
	}
	limit := now.Add(margin).UnixMilli()
	for _, closing := range g.clock.Closing[g.nextClosing:] {
		if closing.At > limit {
			break
		}
		if closing.Cell == c {
			return true
		}
	}
	return false
}

// collapse drops every wall that is due. It runs after movement and before
// explosions, so a landing wall stops this step's blasts like any other wall.
func (g *Game) collapse(now time.Time) {
	if g.clock == nil {
		return
	}
	if !g.suddenDeath && g.clock.SuddenDeathAt > 0 && now.UnixMilli() >= g.clock.SuddenDeathAt {
		g.suddenDeath = true
		g.emit("match.sudden_death", struct {
			EndsAt int64 `json:"endsAt"`
		}{g.clock.EndsAt}, now)
	}
	changed := false
	for g.nextClosing < len(g.clock.Closing) && g.clock.Closing[g.nextClosing].At <= now.UnixMilli() {
		c := g.clock.Closing[g.nextClosing].Cell
		g.nextClosing++
		index := c.Y*g.Arena.Columns + c.X
		if g.Arena.Tiles[index] == Wall {
			continue
		}
		g.Arena.Tiles[index] = Wall
		g.mapRevision++
		g.closed = append(g.closed, c)
		changed = true
		g.emit("arena.closed", struct {
			Cell
			Revision uint64 `json:"revision"`
		}{c, g.mapRevision}, now)
		kept := g.bombs[:0]
		for _, bomb := range g.bombs {
			if bomb.Cell != c {
				kept = append(kept, bomb)
			}
		}
		g.bombs = kept
		items := g.items[:0]
		for _, item := range g.items {
			if item.Cell == c {
				g.emit("powerup.destroyed", item, now)
			} else {
				items = append(items, item)
			}
		}
		g.items = items
		for _, p := range g.players {
			if !p.Eliminated && !p.Respawning && !p.PermanentlyDisconnected && intersects(p, c) {
				if g.training && !p.AI {
					p.LifeSequence++ // Crushed learners restart nearby; the lesson goes on.
					g.emit("player.damaged", struct {
						PlayerID        string `json:"playerId"`
						RemainingLives  int    `json:"remainingLives"`
						InvincibleUntil int64  `json:"invincibleUntil"`
					}{p.ID, p.Lives, p.InvincibleUntil}, now)
					g.startRespawn(p, now)
				} else {
					g.eliminate(p, "crushed", now)
				}
			}
		}
	}
	if changed {
		g.refreshBlastReach()
	}
}

func (g *Game) timeUp(now time.Time) bool {
	return g.clock != nil && now.UnixMilli() >= g.clock.EndsAt
}

func (g *Game) clockSnapshot() *MatchClock {
	if g.clock == nil {
		return nil
	}
	clock := *g.clock
	return &clock
}

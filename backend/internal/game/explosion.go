package game

import "time"

type Flame struct {
	ID        string `json:"id"`
	BombID    string `json:"bombId"`
	OwnerID   string `json:"ownerId"`
	Tiles     []Cell `json:"tiles"`
	ExpiresAt int64  `json:"expiresAt"`
}

type Event struct {
	ID         string `json:"id"`
	MatchID    string `json:"matchId"`
	Sequence   uint64 `json:"sequence"`
	ServerTime int64  `json:"serverTime"`
	Event      string `json:"event"`
	Data       any    `json:"data"`
}

func (g *Game) emit(name string, data any, now time.Time) {
	g.eventSequence++
	g.events = append(g.events, Event{ID: g.entityID("event"), MatchID: g.ID, Sequence: g.eventSequence, ServerTime: now.UnixMilli(), Event: name, Data: data})
}

func (g *Game) TakeEvents() []Event { events := g.events; g.events = nil; return events }

func (g *Game) resolveExplosions(now time.Time) {
	active := g.flames[:0]
	for _, flame := range g.flames {
		if now.UnixMilli() < flame.ExpiresAt {
			active = append(active, flame)
		}
	}
	g.flames = active
	queue := []*Bomb{}
	for _, bomb := range g.bombs {
		due := now.UnixMilli() >= bomb.ExplodeAt
		for _, flame := range g.flames {
			for _, cell := range flame.Tiles {
				if cell == bomb.Cell {
					due = true
				}
			}
		}
		if due {
			queue = append(queue, bomb)
		}
	}
	if len(queue) == 0 {
		return
	}
	// Every detonation in this wave sees the same pre-wave blockers. A block
	// destroyed by one blast still stops all other blasts in this same step.
	before := append([]Tile(nil), g.Arena.Tiles...)
	detonated := make(map[string]bool)
	firstNewFlame := len(g.flames)
	destroyed := make(map[Cell]string)
	for len(queue) > 0 {
		bomb := queue[0]
		queue = queue[1:]
		if detonated[bomb.ID] {
			continue
		}
		detonated[bomb.ID] = true
		cells := []Cell{bomb.Cell}
		for _, direction := range []Cell{{0, -1}, {0, 1}, {-1, 0}, {1, 0}} {
			for distance := 1; distance <= bomb.Range; distance++ {
				cell := Cell{bomb.X + direction.X*distance, bomb.Y + direction.Y*distance}
				if cell.X < 0 || cell.Y < 0 || cell.X >= g.Arena.Columns || cell.Y >= g.Arena.Rows {
					break
				}
				tile := before[cell.Y*g.Arena.Columns+cell.X]
				if tile == Wall {
					break
				}
				cells = append(cells, cell)
				if tile == Block {
					if _, exists := destroyed[cell]; !exists {
						destroyed[cell] = bomb.OwnerID
					}
					break
				}
				blocked := false
				for _, other := range g.bombs {
					if other.Cell == cell {
						if !detonated[other.ID] {
							queue = append(queue, other)
						}
						blocked = true
						break
					}
				}
				if blocked {
					break
				}
			}
		}
		flame := Flame{ID: g.entityID("flame"), BombID: bomb.ID, OwnerID: bomb.OwnerID, Tiles: cells, ExpiresAt: now.Add(g.Config.FlameDuration).UnixMilli()}
		g.flames = append(g.flames, flame)
		g.emit("bomb.exploded", flame, now)
	}
	remaining := g.bombs[:0]
	for _, bomb := range g.bombs {
		if !detonated[bomb.ID] {
			remaining = append(remaining, bomb)
		}
	}
	g.bombs = remaining
	g.burnItems(g.flames[firstNewFlame:], now)
	// Apply changes in row-major order, never Go map iteration order.
	for y := range g.Arena.Rows {
		for x := range g.Arena.Columns {
			cell := Cell{x, y}
			owner, hit := destroyed[cell]
			if !hit {
				continue
			}
			g.Arena.Tiles[y*g.Arena.Columns+x] = Empty
			g.mapRevision++
			g.destroyed = append(g.destroyed, cell)
			if p := g.find(owner); p != nil {
				p.Stats.BlocksDestroyed++
			}
			g.emit("block.destroyed", struct {
				Cell
				Revision uint64 `json:"revision"`
			}{cell, g.mapRevision}, now)
			g.reveal(cell, now)
		}
	}
}

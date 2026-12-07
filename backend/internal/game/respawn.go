package game

import (
	"math"
	"time"
)

// Tile centers contain the full player footprint. Minimize distance from the
// original spawn, breaking ties in map order.
func (g *Game) tryRespawn(p *Player, now time.Time) {
	best := math.Inf(1)
	var target Point
	for y := 0; y < g.Arena.Rows; y++ {
		for x := 0; x < g.Arena.Columns; x++ {
			c := Cell{x, y}
			pos := Point{float64(x) + .5, float64(y) + .5}
			distance := math.Abs(pos.X-p.home.X) + math.Abs(pos.Y-p.home.Y)
			if distance >= best || g.Arena.Solid(x, y) || g.bombAt(c) != nil || g.burning(c, now.UnixMilli()) || g.closingSoon(c, now, closingMargin) {
				continue
			}
			best, target = distance, pos
		}
	}
	if !math.IsInf(best, 1) {
		p.X, p.Y = target.X, target.Y
		p.Respawning = false
		g.revokePassage()
		p.InvincibleUntil = now.Add(g.Config.Invincibility).UnixMilli()
	}
}

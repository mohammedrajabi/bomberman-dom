package game

import "math"

func horizontal(direction string) bool { return direction == "left" || direction == "right" }
func sign(direction string) float64 {
	if direction == "left" || direction == "up" {
		return -1
	}
	return 1
}

// movePlayer is mirrored by frontend/src/game/movement.js. All alignment and
// buffered turning spends the same Manhattan distance budget as straight travel.
func (g *Game) movePlayer(p *Player, budget float64) {
	direction := p.InputDirection
	h := horizontal(direction)
	solid := func(x, y int) bool { return g.solidFor(p, x, y) }
	for attempts := 0; attempts < 3 && budget > epsilon; attempts++ {
		axis, cross := p.Y, p.X
		if h {
			axis, cross = p.X, p.Y
		}
		center := math.Floor(cross) + .5
		offset := center - cross
		turn := p.TravelDirection != "" && h != horizontal(p.TravelDirection)
		// Buffer an early perpendicular turn only toward a nearby, reachable
		// intersection. Never continue indefinitely in an obsolete direction.
		if turn {
			forward := sign(p.TravelDirection)
			next := center
			if (next-cross)*forward < -epsilon {
				next += forward
			}
			x, y := next, axis
			if h {
				x, y = axis, next
			}
			if distance := (next - cross) * forward; distance > epsilon && distance <= .35+epsilon && g.fitsPlayer(p, x, y) && math.Abs(sweep(axis, next, sign(direction)*.01, h, solid)-axis) > epsilon {
				moved := sweep(cross, axis, forward*min(budget, distance), !h, solid)
				budget -= math.Abs(moved - cross)
				if h {
					p.Y = moved
				} else {
					p.X = moved
				}
				if math.Abs(moved-next) > epsilon {
					return
				}
				continue
			}
		}
		x, y := center, axis
		if h {
			x, y = axis, center
		}
		// An off-center approach to a one-tile opening can touch a jamb.
		// Align along its face only when the centered forward path is open.
		align := math.Abs(offset) <= .15+epsilon
		if !align && (!turn || math.Abs(offset) <= .35+epsilon) {
			align = math.Abs(sweep(axis, cross, sign(direction)*budget, h, solid)-axis) <= epsilon
		}
		if align && g.fitsPlayer(p, x, y) && math.Abs(sweep(axis, center, sign(direction)*.01, h, solid)-axis) > epsilon {
			amount := math.Copysign(min(budget, math.Abs(offset)), offset)
			aligned := sweep(cross, axis, amount, !h, solid)
			budget -= math.Abs(aligned - cross)
			cross = aligned
			if h {
				p.Y = cross
			} else {
				p.X = cross
			}
			if math.Abs(center-cross) > epsilon {
				return
			}
		}
		moved := sweep(axis, cross, sign(direction)*budget, h, solid)
		pushFace := moved
		if p.BombPush && p.BombPass {
			collider := *p
			collider.BombPass = false
			pushFace = sweep(axis, cross, sign(direction)*budget, h, func(x, y int) bool { return g.solidFor(&collider, x, y) })
		}
		if p.BombPush && math.Abs(pushFace-axis)+epsilon < budget {
			x, y := cross, pushFace
			if h {
				x, y = pushFace, cross
			}
			if g.pushBomb(p, x, y, direction) {
				moved = sweep(axis, cross, sign(direction)*budget, h, solid)
			}
		}
		if h {
			p.X = moved
		} else {
			p.Y = moved
		}
		if math.Abs(moved-axis) > epsilon {
			p.TravelDirection = direction
		}
		return
	}
}

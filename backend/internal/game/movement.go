package game

import (
	"fmt"
	"math"
	"time"
)

const Speed = 3.0                    // Tiles per second; clients cannot override this.
const MaxSequence = 9007199254740991 // Largest exact JavaScript integer.

type Input struct {
	Sequence  uint64 `json:"sequence"`
	Direction string `json:"direction"`
	Moving    bool   `json:"moving"`
}

func (g *Game) Input(id string, input Input, now time.Time) (string, string) {
	if g.result != nil {
		return "match_ended", "This match has ended."
	}
	p := g.find(id)
	if p == nil || !p.Connected || p.PermanentlyDisconnected {
		return "not_in_match", "You are not connected to the active match."
	}
	if p.Eliminated {
		return "spectator", "Spectators cannot move."
	}
	if input.Sequence == 0 || input.Sequence > MaxSequence {
		return "invalid_input", "Sequence must be a positive safe integer."
	}
	switch input.Direction {
	case "up", "down", "left", "right":
	default:
		return "invalid_direction", "Choose up, down, left, or right."
	}
	if input.Sequence <= p.Sequence {
		return "", ""
	} // Duplicate/stale packets cannot replace current input.
	p.credits = min(40, p.credits+max(0, now.Sub(p.creditTime).Seconds())*40)
	p.creditTime = now
	if p.credits < 1 && input.Moving {
		return "input_rate_limited", "Too many movement changes. Slow down."
	}
	// Releases always pass the limiter so a flood cannot leave movement stuck on.
	p.credits = max(0, p.credits-1)
	p.Sequence, p.Direction, p.inputMoving = input.Sequence, input.Direction, input.Moving
	g.stateSequence++
	if !input.Moving {
		p.Moving = false
	}
	return "", ""
}

func (g *Game) step() {
	for _, p := range g.players {
		p.Moving = false
		if !p.Connected || p.PermanentlyDisconnected || p.Eliminated || !p.inputMoving {
			continue
		}
		oldX, oldY := p.X, p.Y
		distance := Speed * Step.Seconds()
		// Gentle corridor alignment allows quick turns near a tile center.
		if p.Direction == "up" || p.Direction == "down" {
			center := math.Floor(p.X) + .5
			if offset := math.Abs(center - p.X); offset <= .15+epsilon && g.fitsPlayer(p, center, p.Y) {
				p.X = center
				distance = max(0, distance-offset)
			}
			if p.Direction == "up" {
				distance = -distance
			}
			p.Y = sweep(p.Y, p.X, distance, false, func(x, y int) bool { return g.solidFor(p, x, y) })
		} else {
			center := math.Floor(p.Y) + .5
			if offset := math.Abs(center - p.Y); offset <= .15+epsilon && g.fitsPlayer(p, p.X, center) {
				p.Y = center
				distance = max(0, distance-offset)
			}
			if p.Direction == "left" {
				distance = -distance
			}
			p.X = sweep(p.X, p.Y, distance, true, func(x, y int) bool { return g.solidFor(p, x, y) })
		}
		p.Moving = math.Abs(p.X-oldX) > epsilon || math.Abs(p.Y-oldY) > epsilon
	}
}

func ValidateRoster(players []Identity) error {
	if len(players) < 2 || len(players) > 4 {
		return fmt.Errorf("match needs 2–4 players")
	}
	ids := make(map[string]bool)
	for _, p := range players {
		if p.ID == "" || ids[p.ID] {
			return fmt.Errorf("match needs unique player identities")
		}
		ids[p.ID] = true
	}
	return nil
}

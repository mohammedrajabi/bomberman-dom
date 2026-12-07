package game

import (
	"fmt"
	"time"
)

const Speed = 3.0                    // Tiles per second; clients cannot override this.
const MaxSequence = 9007199254740991 // Largest exact JavaScript integer.

type Input struct {
	Sequence  uint64 `json:"sequence"`
	Direction string `json:"direction"`
	Moving    bool   `json:"moving"`
}

type timedInput struct {
	Input
	at time.Time
}

func (g *Game) Input(id string, input Input, now time.Time) (string, string) {
	if g.result != nil {
		return "match_ended", "This match has ended."
	}
	if code, message := g.counting(now); code != "" {
		return code, message
	}
	p := g.find(id)
	if p == nil || !p.Connected || p.PermanentlyDisconnected {
		return "not_in_match", "You are not connected to the active match."
	}
	if p.Respawning {
		return "respawning", "Waiting for a safe spawn."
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
	// Only server receipt time assigns movement duration. Neither packet count nor
	// client timestamps can create simulation time. Clamp stale callers to the
	// last simulated boundary (also important after bounded catch-up).
	at := now
	if at.Before(g.lastStep) {
		at = g.lastStep
	}
	if n := len(p.pending); n > 0 && at.Before(p.pending[n-1].at) {
		at = p.pending[n-1].at
	}
	if len(p.pending) >= 128 {
		if input.Moving {
			return "input_rate_limited", "Too many pending inputs."
		}
		// Preserve the release even when an abusive consumer fills the bounded queue.
		p.pending[len(p.pending)-1] = timedInput{input, at}
	} else {
		p.pending = append(p.pending, timedInput{input, at})
	}
	p.Sequence, p.Direction, p.inputMoving = input.Sequence, input.Direction, input.Moving
	g.stateSequence++
	if !input.Moving {
		p.Moving = false
	}
	return "", ""
}

// Input edges split a fixed step into measured intervals, so a 10ms tap
// receives 10ms of movement rather than vanishing or receiving a whole tick.
func (g *Game) step(start, end time.Time) {
	for _, p := range g.players {
		p.Moving = false
		if !p.Connected || p.PermanentlyDisconnected || p.Eliminated || p.Respawning {
			p.pending = nil
			p.Held = false
			continue
		}
		cursor := start
		consumed := 0
		for _, event := range p.pending {
			if event.at.After(end) {
				break
			}
			at := event.at
			if at.Before(cursor) {
				at = cursor
			}
			g.moveInterval(p, at.Sub(cursor))
			p.ProcessedSequence, p.InputReceivedAt = event.Sequence, at.UnixMilli()
			p.InputDirection, p.Held = event.Direction, event.Moving
			cursor = at
			consumed++
		}
		p.pending = p.pending[consumed:]
		g.moveInterval(p, end.Sub(cursor))
		if !p.Held {
			p.Moving = false
		}
	}
}

func (g *Game) moveInterval(p *Player, duration time.Duration) {
	if !p.Held {
		return
	}
	// Small bounded movement slices match prediction and revoke bomb passage as
	// soon as the owner fully exits, even when several input edges share a tick.
	for duration > 0 {
		part := min(duration, 10*time.Millisecond)
		oldX, oldY := p.X, p.Y
		g.movePlayer(p, p.Speed*part.Seconds())
		p.Moving = p.Moving || p.X != oldX || p.Y != oldY
		g.revokePassage()
		duration -= part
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

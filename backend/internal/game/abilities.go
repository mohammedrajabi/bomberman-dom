package game

import "time"

const MaxLives = 5
const DefaultDetonatorLifetime = 15 * time.Second

type Abilities struct {
	BombPush  bool `json:"bombPush"`
	BombPass  bool `json:"bombPass"`
	BlockPass bool `json:"blockPass"`
	Detonator bool `json:"detonator"`
}

// A probe just beyond the swept obstacle face identifies the bomb being touched.
// Collision queries themselves remain read-only, including buffered-turn probes.
func (g *Game) pushBomb(p *Player, x, y float64, direction string) bool {
	probe := *p
	probe.X, probe.Y = x, y
	delta := Cell{}
	switch direction {
	case "up":
		delta.Y = -1
		probe.Y -= 4 * epsilon
	case "down":
		delta.Y = 1
		probe.Y += 4 * epsilon
	case "left":
		delta.X = -1
		probe.X -= 4 * epsilon
	case "right":
		delta.X = 1
		probe.X += 4 * epsilon
	}
	for _, bomb := range g.bombs {
		if !intersects(&probe, bomb.Cell) || (bomb.OwnerID == p.ID && bomb.OwnerPassage) {
			continue
		}
		dest := Cell{bomb.X + delta.X, bomb.Y + delta.Y}
		if !g.canPushInto(dest) {
			return false
		}
		bomb.Cell, bomb.OwnerPassage = dest, false
		g.refreshBlastReach()
		g.stateSequence++
		g.emit("bomb.pushed", *bomb, g.lastStep.Add(Step))
		return true
	}
	return false
}

func (g *Game) canPushInto(dest Cell) bool {
	if g.Arena.Solid(dest.X, dest.Y) || g.bombAt(dest) != nil {
		return false
	}
	for _, p := range g.players {
		if !p.Eliminated && !p.PermanentlyDisconnected && !p.Respawning && intersects(p, dest) {
			return false
		}
	}
	return true
}

func (g *Game) Detonate(id string, now time.Time) (string, string) {
	if g.result != nil {
		return "match_ended", "This match has ended."
	}
	p := g.find(id)
	if p == nil || !p.Connected || p.PermanentlyDisconnected {
		return "not_in_match", "You are not connected to this match."
	}
	if p.Eliminated {
		return "spectator", "Spectators cannot detonate bombs."
	}
	if p.Respawning {
		return "respawning", "Waiting for a safe spawn."
	}
	if !p.Detonator {
		return "no_detonator", "Collect Detonator before detonating bombs."
	}
	if !p.lastDetonateRequest.IsZero() && now.Sub(p.lastDetonateRequest) < 100*time.Millisecond {
		return "detonate_rate_limited", "Please wait before detonating another bomb."
	}
	p.lastDetonateRequest = now
	for _, bomb := range g.bombs {
		if bomb.OwnerID == id && !bomb.Triggered {
			bomb.Triggered = true
			g.stateSequence++
			g.emit("bomb.detonated", *bomb, now)
			return "", ""
		}
	}
	return "no_active_bomb", "There are no active bombs to detonate."
}

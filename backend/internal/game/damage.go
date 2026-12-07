package game

import "time"

type Statistics struct {
	BombsPlaced     int `json:"bombsPlaced"`
	BlocksDestroyed int `json:"blocksDestroyed"`
	Eliminations    int `json:"eliminations"`
}

func (g *Game) damagePlayers(now time.Time) {
	for _, p := range g.players {
		if p.Eliminated || p.PermanentlyDisconnected {
			continue
		}
		if p.Respawning {
			g.tryRespawn(p, now)
			continue
		}
		if now.UnixMilli() < p.InvincibleUntil {
			continue
		}
		var source *Flame
		for i := range g.flames {
			flame := &g.flames[i]
			if g.mode == "coop" && !p.AI && flame.OwnerID != p.ID && flame.OwnerID != g.brain.player.ID {
				continue
			}
			for _, cell := range flame.Tiles {
				if intersects(p, cell) {
					source = flame
					break
				}
			}
			if source != nil {
				break
			}
		}
		if source == nil {
			continue
		}
		p.Lives--
		if p.Lives <= 0 && g.training && !p.AI {
			p.Lives = g.Config.Lives // The tutorial refills lives instead of ending the lesson.
		}
		p.LifeSequence++
		p.InvincibleUntil = now.Add(g.Config.Invincibility).UnixMilli()
		g.emit("player.damaged", struct {
			PlayerID        string `json:"playerId"`
			RemainingLives  int    `json:"remainingLives"`
			InvincibleUntil int64  `json:"invincibleUntil"`
		}{p.ID, p.Lives, p.InvincibleUntil}, now)
		if p.Lives > 0 {
			g.startRespawn(p, now)
		} else {
			g.eliminate(p, "explosion", now)
			if owner := g.find(source.OwnerID); owner != nil && owner != p {
				owner.Stats.Eliminations++
			}
		}
	}
}

// startRespawn clears a hit player's input and moves them to the nearest safe tile.
func (g *Game) startRespawn(p *Player, now time.Time) {
	p.Respawning = true
	p.pending = nil
	p.Held, p.inputMoving, p.Moving = false, false, false
	p.Direction, p.InputDirection, p.TravelDirection = "down", "down", ""
	p.ProcessedSequence = p.Sequence
	p.InputReceivedAt = 0
	g.tryRespawn(p, now)
}

func (g *Game) eliminate(p *Player, reason string, now time.Time) {
	if p.Eliminated {
		return
	}
	p.Eliminated, p.Lives, p.Moving, p.inputMoving = true, 0, false, false
	p.Held, p.pending, p.TravelDirection = false, nil, ""
	p.eliminatedAt = now.UnixMilli()
	g.emit("player.eliminated", struct {
		PlayerID string `json:"playerId"`
		Reason   string `json:"reason"`
	}{p.ID, reason}, now)
}

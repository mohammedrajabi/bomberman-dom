package game

import "time"

type Identity struct {
	ID        string `json:"id"`
	Nickname  string `json:"nickname"`
	SkinID    string `json:"skinId"`
	Connected bool   `json:"connected"`
}

type Player struct {
	Identity
	X                       float64 `json:"x"`
	Y                       float64 `json:"y"`
	Direction               string  `json:"direction"`
	Moving                  bool    `json:"moving"`
	Sequence                uint64  `json:"sequence"`
	PermanentlyDisconnected bool    `json:"permanentlyDisconnected"`
	inputMoving             bool
	credits                 float64
	creditTime              time.Time
}

func spawn(identity Identity, index int, now time.Time) *Player {
	point := Spawns[index]
	return &Player{Identity: identity, X: point.X, Y: point.Y, Direction: "down", credits: 40, creditTime: now}
}

// SetConnection stops motion on disconnect/takeover and resets connection-local sequences.
func (g *Game) SetConnection(id string, connected, permanent bool) {
	if p := g.find(id); p != nil {
		p.Connected, p.PermanentlyDisconnected = connected, permanent
		p.Moving, p.inputMoving = false, false
		if connected {
			p.Sequence = 0
		}
	}
}

func (g *Game) find(id string) *Player {
	for _, p := range g.players {
		if p.ID == id {
			return p
		}
	}
	return nil
}

package game

import "time"

type Identity struct {
	ID        string `json:"id"`
	Nickname  string `json:"nickname"`
	SkinID    string `json:"skinId"`
	Connected bool   `json:"connected"`
}

type Player struct {
	Team       string `json:"team,omitempty"`
	AI         bool   `json:"ai,omitempty"`
	home       Point
	Respawning bool `json:"respawning,omitempty"`
	Identity
	X                       float64 `json:"x"`
	Y                       float64 `json:"y"`
	Direction               string  `json:"direction"`
	Moving                  bool    `json:"moving"`
	Sequence                uint64  `json:"sequence"`
	ProcessedSequence       uint64  `json:"processedSequence"`
	InputReceivedAt         int64   `json:"inputReceivedAt"`
	InputDirection          string  `json:"inputDirection"`
	Held                    bool    `json:"inputMoving"`
	TravelDirection         string  `json:"travelDirection"`
	Speed                   float64 `json:"speed"`
	PermanentlyDisconnected bool    `json:"permanentlyDisconnected"`
	Lives                   int     `json:"lives"`
	LifeSequence            uint64  `json:"lifeSequence"`
	Abilities
	Eliminated          bool       `json:"eliminated"`
	InvincibleUntil     int64      `json:"invincibleUntil"`
	BombCapacity        int        `json:"bombCapacity"`
	FlameRange          int        `json:"flameRange"`
	Stats               Statistics `json:"stats"`
	eliminatedAt        int64
	lastBombRequest     time.Time
	lastDetonateRequest time.Time
	inputMoving         bool
	credits             float64
	creditTime          time.Time
	pending             []timedInput
}

func spawn(identity Identity, index int, now time.Time) *Player {
	point := Spawns[index]
	return &Player{home: point, Identity: identity, X: point.X, Y: point.Y, Direction: "down", InputDirection: "down", Speed: Speed, credits: 40, creditTime: now}
}

// SetConnection stops motion on disconnect/takeover and resets connection-local sequences.
func (g *Game) SetConnection(id string, connected, permanent bool) {
	if p := g.find(id); p != nil {
		g.stateSequence++
		p.Connected, p.PermanentlyDisconnected = connected, permanent
		p.Moving, p.inputMoving = false, false
		p.Held, p.pending, p.TravelDirection = false, nil, ""
		p.ProcessedSequence, p.InputReceivedAt = 0, 0
		if connected {
			p.Sequence = 0
		}
	}
}

// Damage advances LifeSequence. Extra Life leaves it unchanged so a pending
// release is still valid. Lives-only clients retain the previous protocol.
func (g *Game) CurrentLife(id string, lives *int, sequence *uint64) bool {
	p := g.find(id)
	if p == nil {
		return false
	}
	if sequence != nil {
		return p.LifeSequence == *sequence
	}
	return lives == nil || p.Lives == *lives
}

func (g *Game) find(id string) *Player {
	for _, p := range g.players {
		if p.ID == id {
			return p
		}
	}
	return nil
}

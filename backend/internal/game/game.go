// Package game simulates one match. The owner must serialize all method calls.
// The lobby manager's mutex is the only state lock; no per-player loops exist.
package game

import "time"

const Step = 50 * time.Millisecond

type Snapshot struct {
	MatchID    string   `json:"matchId"`
	Tick       uint64   `json:"tick"`
	ServerTime int64    `json:"serverTime"`
	Players    []Player `json:"players"`
}

type Started struct {
	ID        string `json:"id"`
	MapID     string `json:"mapId"`
	Arena     Arena  `json:"arena"`
	StartedAt int64  `json:"startedAt"`
	Snapshot
}

type Game struct {
	ID       string
	MapID    string
	Arena    Arena
	players  []*Player
	started  time.Time
	lastStep time.Time
	tick     uint64
}

func New(id, theme string, roster []Identity, now time.Time, seed int64) *Game {
	if err := ValidateRoster(roster); err != nil {
		panic(err)
	} // Internal invariant, never built from client payloads.
	g := &Game{ID: id, MapID: theme, Arena: Generate(seed), started: now, lastStep: now}
	for i, identity := range roster {
		g.players = append(g.players, spawn(identity, i, now))
	}
	return g
}

// Advance uses fixed steps and caps recovery at 250ms after a server stall.
// Delayed client packets never determine the timestep or movement distance.
func (g *Game) Advance(now time.Time) bool {
	if now.Sub(g.lastStep) > 5*Step {
		g.lastStep = now.Add(-5 * Step)
	}
	changed := false
	for !now.Before(g.lastStep.Add(Step)) {
		g.step()
		g.lastStep = g.lastStep.Add(Step)
		g.tick++
		changed = true
	}
	return changed
}

func (g *Game) Snapshot() Snapshot {
	result := Snapshot{MatchID: g.ID, Tick: g.tick, ServerTime: g.lastStep.UnixMilli(), Players: make([]Player, 0, len(g.players))}
	for _, p := range g.players {
		result.Players = append(result.Players, *p)
	}
	return result
}

func (g *Game) Started() Started {
	return Started{ID: g.ID, MapID: g.MapID, Arena: g.Arena, StartedAt: g.started.UnixMilli(), Snapshot: g.Snapshot()}
}

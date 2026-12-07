// Package game simulates one match. The owner must serialize all method calls.
// The lobby manager's mutex is the only state lock; no per-player loops exist.
package game

import (
	"math/rand"
	"time"
)

const Step = 50 * time.Millisecond

type Snapshot struct {
	Mode            string    `json:"mode"`
	Difficulty      string    `json:"difficulty,omitempty"`
	Powerups        []Powerup `json:"powerups"`
	MatchID         string    `json:"matchId"`
	Tick            uint64    `json:"tick"`
	ServerTime      int64     `json:"serverTime"`
	Players         []Player  `json:"players"`
	Bombs           []Bomb    `json:"bombs"`
	Flames          []Flame   `json:"flames"`
	DestroyedBlocks []Cell    `json:"destroyedBlocks"`
	ClosedCells     []Cell    `json:"closedCells"`
	MapRevision     uint64    `json:"mapRevision"`
	ActivePlayers   int       `json:"activePlayers"`
	Status          string    `json:"status"`
	Result          *Result   `json:"result,omitempty"`
	StateSequence   uint64    `json:"stateSequence"`
	EventSequence   uint64    `json:"eventSequence"`
}

type Started struct {
	MaxLives      int           `json:"maxLives"`
	UpgradeLimits UpgradeLimits `json:"upgradeLimits"`
	ID            string        `json:"id"`
	MapID         string        `json:"mapId"`
	Arena         Arena         `json:"arena"`
	StartedAt     int64         `json:"startedAt"`
	Clock         *MatchClock   `json:"clock,omitempty"`
	Snapshot
}

type Game struct {
	mode          string
	brain         *botBrain
	items         []Powerup
	dropRNG       *rand.Rand
	ID            string
	MapID         string
	Arena         Arena
	players       []*Player
	started       time.Time
	lastStep      time.Time
	tick          uint64
	Config        Config
	bombs         []*Bomb
	flames        []Flame
	destroyed     []Cell
	closed        []Cell
	clock         *MatchClock
	nextClosing   int
	suddenDeath   bool
	training      bool // Tutorial: the human learner respawns instead of being eliminated.
	mapRevision   uint64
	nextEntity    uint64
	eventSequence uint64
	events        []Event
	result        *Result
	stateSequence uint64
}

func New(id, theme string, roster []Identity, now time.Time, seed int64) *Game {
	return NewWithConfig(id, theme, roster, now, seed, DefaultConfig())
}

func NewWithConfig(id, theme string, roster []Identity, now time.Time, seed int64, config Config) *Game {
	if err := ValidateRoster(roster); err != nil {
		panic(err)
	} // Internal invariant, never built from client payloads.
	if config.Fuse < Step || config.FlameDuration < Step || config.Invincibility < Step || config.Capacity < 1 || config.Range < 1 || config.Lives < 1 {
		panic("invalid combat configuration")
	}
	g := &Game{mode: "ffa", ID: id, MapID: theme, Arena: Generate(seed), started: now, lastStep: now, Config: config}
	g.dropRNG = newDropRNG(seed)
	g.clock = newClock(now, config)
	for i, identity := range roster {
		p := spawn(identity, i, now)
		p.Lives, p.BombCapacity, p.FlameRange = config.Lives, config.Capacity, config.Range
		g.players = append(g.players, p)
	}
	return g
}

// Advance uses fixed steps and caps recovery at 250ms after a server stall.
// Delayed client packets never determine the timestep or movement distance.
func (g *Game) Advance(now time.Time) bool {
	if g.result != nil {
		return false
	}
	if now.Before(g.started) {
		// Count-in: nothing simulates yet. Keep the snapshot time current so a
		// reconnecting client still sees how long the countdown has left.
		g.lastStep = now
		return false
	}
	if g.lastStep.Before(g.started) {
		g.lastStep = g.started
	}
	if now.Sub(g.lastStep) > 5*Step {
		g.lastStep = now.Add(-5 * Step)
	}
	changed := false
	for !now.Before(g.lastStep.Add(Step)) {
		if g.brain != nil {
			g.driveBot(g.lastStep)
		}
		g.step(g.lastStep, g.lastStep.Add(Step))
		g.lastStep = g.lastStep.Add(Step)
		g.tick++
		g.revokePassage()
		g.collapse(g.lastStep)
		g.resolveExplosions(g.lastStep)
		g.damagePlayers(g.lastStep)
		g.ResolveResult(g.lastStep)
		if g.result == nil {
			g.collectItems(g.lastStep)
		} else {
			g.items = nil
		}
		g.stateSequence++
		changed = true
		if g.result != nil {
			break
		}
	}
	return changed
}

// CountIn delays play by d after creation. Commands are refused and no step
// runs until then; the match clock starts when play does.
func (g *Game) CountIn(d time.Duration) {
	g.started = g.started.Add(d)
	g.clock = newClock(g.started, g.Config)
}

// counting reports whether the opening countdown is still running.
func (g *Game) counting(now time.Time) (string, string) {
	if now.Before(g.started) {
		return "match_starting", "The match starts after the countdown."
	}
	return "", ""
}

func (g *Game) Snapshot() Snapshot {
	result := Snapshot{Mode: g.mode, MatchID: g.ID, Tick: g.tick, ServerTime: g.lastStep.UnixMilli(), Players: make([]Player, 0, len(g.players)), Bombs: []Bomb{}, Flames: append([]Flame{}, g.flames...), DestroyedBlocks: append([]Cell{}, g.destroyed...), ClosedCells: append([]Cell{}, g.closed...), MapRevision: g.mapRevision, ActivePlayers: g.activeCount(), Status: "playing", Result: g.result, StateSequence: g.stateSequence, EventSequence: g.eventSequence}
	if g.brain != nil {
		result.Difficulty = g.brain.difficulty
	}
	if g.result != nil {
		result.Status = "ended"
	}
	result.Powerups = append([]Powerup{}, g.items...)
	for _, bomb := range g.bombs {
		result.Bombs = append(result.Bombs, *bomb)
	}
	for _, p := range g.players {
		result.Players = append(result.Players, *p)
	}
	return result
}

func (g *Game) Started() Started {
	return Started{MaxLives: MaxLives, UpgradeLimits: g.Config.Powerups.Limits, ID: g.ID, MapID: g.MapID, Arena: g.Arena, StartedAt: g.started.UnixMilli(), Clock: g.clockSnapshot(), Snapshot: g.Snapshot()}
}

package game

import "time"

// This file holds every game rule meant to be tuned. Lobby timers are at the
// top of internal/lobby/lobby.go. Restart the server after a change.

// Columns and Rows are the arena size in tiles, including the outer walls.
const Columns, Rows = 15, 13

// Speed is the starting speed in tiles per second; clients cannot override it.
const Speed = 3.0

// MaxLives caps what Extra Life can add; Config.Lives is the starting count.
const MaxLives = 5

// Matches last MatchDuration. Walls start closing in at SuddenDeath.
const (
	MatchDuration = 150 * time.Second
	SuddenDeath   = 90 * time.Second
)

type Config struct {
	Powerups      PowerupConfig
	Fuse          time.Duration
	FlameDuration time.Duration
	Invincibility time.Duration // Protection after losing a life.
	Capacity      int           // Bombs a player can have placed at once.
	Range         int           // Blast reach in tiles.
	Lives         int
	// Zero MatchDuration disables the clock; zero SuddenDeath disables walls.
	MatchDuration time.Duration
	SuddenDeath   time.Duration
}

func DefaultConfig() Config {
	return Config{
		Powerups:      defaultPowerups(),
		Fuse:          2 * time.Second,
		FlameDuration: 400 * time.Millisecond,
		Invincibility: 1250 * time.Millisecond,
		Capacity:      1,
		Range:         2,
		Lives:         3,
		MatchDuration: MatchDuration,
		SuddenDeath:   SuddenDeath,
	}
}

type PowerupConfig struct {
	DropChance                    float64 // Chance that a destroyed block drops one.
	BombIncrement, FlameIncrement int
	SpeedIncrement                float64
	Limits                        UpgradeLimits
	Weights                       []DropWeight
}

// DropWeight sets how common a power-up is relative to the others.
type DropWeight struct {
	Type   string
	Weight int
}

// UpgradeLimits caps what a player can reach by collecting upgrades.
type UpgradeLimits struct {
	Bomb  int     `json:"bomb"`
	Flame int     `json:"flame"`
	Speed float64 `json:"speed"`
}

func defaultPowerups() PowerupConfig {
	return PowerupConfig{
		DropChance:     .30,
		BombIncrement:  1,
		FlameIncrement: 1,
		SpeedIncrement: .5,
		Limits:         UpgradeLimits{Bomb: 5, Flame: 6, Speed: 5},
		Weights: []DropWeight{
			{"bomb", 20},
			{"flame", 20},
			{"speed", 20},
			{"bomb-push", 10},
			{"bomb-pass", 10},
			{"block-pass", 10},
			{"detonator", 5},
			{"extra-life", 5},
		},
	}
}

type difficultyRules struct {
	think, bombInterval time.Duration
	margin              int64 // Extra escape time, in milliseconds.
	pickupBonus         int
	// trap: simulate the rival's escape and go for bombs that leave none
	// to a player who needs react to notice the bomb and start moving.
	trap  bool
	react time.Duration
}

var botLevels = map[string]difficultyRules{
	"easy": {
		think: 450 * time.Millisecond, bombInterval: 4 * time.Second,
		margin: 80, pickupBonus: 6,
	},
	"normal": {
		think: 250 * time.Millisecond, bombInterval: 2 * time.Second,
		margin: 150, pickupBonus: 14,
	},
	"hard": {
		think: 120 * time.Millisecond, bombInterval: 700 * time.Millisecond,
		margin: 60, pickupBonus: 22,
		trap: true, react: 250 * time.Millisecond,
	},
}

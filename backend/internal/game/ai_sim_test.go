package game

import (
	"fmt"
	"os"
	"testing"
	"time"
)

// Opt-in AI benchmark: ARENA_AI_SIM=1 go test -run TestAISimulation -v ./internal/game/
// Plays many seeded full-length matches (with sudden death) and reports how
// the bot dies and how often it wins.
type simStats struct {
	matches, botWins, humanWins, draws, timeouts int
	selfDeaths, otherDeaths, bombs, kills, hits  int
	botTime                                      time.Duration
}

// simulate plays one match against a scripted opponent driven by the bot's
// own planner: idle, a human-like "player", or another difficulty.
func simulate(level string, seed int64, opponent string, limit time.Duration) (s simStats) {
	g := NewAIMatch(fmt.Sprint("sim", seed), "starlight", roster(1), epoch, seed, "solo", level)
	if limit < g.Config.MatchDuration {
		g.clock = nil // Short runs skip sudden death.
	}
	bot, human := g.brain.player, g.players[0]
	var shadow *botBrain
	if rules, ok := botLevels[opponent]; ok {
		shadow = &botBrain{player: human, difficulty: opponent, rules: rules}
	}
	if opponent == "player" {
		// A human-like rival: notices danger ~350ms late and bombs less often.
		shadow = &botBrain{player: human, difficulty: "normal", rules: difficultyRules{think: 350 * time.Millisecond, bombInterval: 2500 * time.Millisecond, margin: 0, pickupBonus: 10}}
	}
	now := epoch
	lives, theirs := bot.Lives, human.Lives
	for now.Sub(epoch) < limit && g.result == nil {
		now = now.Add(Step)
		if shadow != nil {
			g.driveAs(shadow, g.lastStep)
		}
		before := *bot
		decision, target, walking := g.brain.decision, g.brain.target, g.brain.walking
		g.Advance(now)
		if bot.Lives < lives || bot.Eliminated && lives > 0 {
			self := false
			for _, f := range g.flames {
				for _, c := range f.Tiles {
					if f.OwnerID == bot.ID && intersects(&before, c) {
						self = true
					}
				}
			}
			if self && simLog != nil && *simLog > 0 {
				*simLog--
				bombs := ""
				for _, b := range g.bombs {
					bombs += fmt.Sprintf(" bomb%v in %dms", b.Cell, b.ExplodeAt-now.UnixMilli())
				}
				for _, f := range g.flames {
					if f.ExpiresAt-now.UnixMilli() >= 350 {
						bombs += fmt.Sprintf(" boom@%v", f.Tiles[0])
					}
				}
				simTrace(fmt.Sprintf("%s seed %d t=%.2fs at (%.2f,%.2f) dir %s moving %v decision %s target %v walking %v |%s",
					level, seed, now.Sub(epoch).Seconds(), before.X, before.Y, before.Direction, before.Moving, decision, target, walking, bombs))
			}
			if self {
				s.selfDeaths++
			} else {
				s.otherDeaths++
			}
		}
		lives = bot.Lives
		if human.Lives < theirs {
			s.hits += theirs - human.Lives
		}
		theirs = human.Lives
	}
	s.matches, s.bombs, s.kills, s.botTime = 1, bot.Stats.BombsPlaced, bot.Stats.Eliminations, now.Sub(epoch)
	switch {
	case g.result == nil:
		s.timeouts++
	case g.result.Draw && g.result.Reason == "time":
		s.timeouts++
	case g.result.Draw:
		s.draws++
	case g.result.WinningSide == "ai":
		s.botWins++
	default:
		s.humanWins++
	}
	return
}

var simLog *int
var simTrace = func(string) {}

// driveAs runs the bot planner for another player (used as a sparring partner).
func (g *Game) driveAs(b *botBrain, now time.Time) {
	// Swap roles so the sparring partner hunts the real bot.
	saved := g.brain
	g.brain = b
	b.player.AI, saved.player.AI = true, false
	g.driveBot(now)
	b.player.AI, saved.player.AI = false, true
	g.brain = saved
}

func TestAISimulation(t *testing.T) {
	if os.Getenv("ARENA_AI_SIM") == "" {
		t.Skip("set ARENA_AI_SIM=1")
	}
	budget := 12
	simLog = &budget
	simTrace = func(line string) { t.Log(line) }
	opponents := []string{"idle", "player", "normal", "hard"}
	if only := os.Getenv("ARENA_AI_SIM_VS"); only != "" {
		opponents = []string{only}
	}
	levels := []string{"easy", "normal", "hard"}
	if only := os.Getenv("ARENA_AI_SIM_LEVEL"); only != "" {
		levels = []string{only}
	}
	for _, opponent := range opponents {
		for _, level := range levels {
			var total simStats
			for seed := int64(1); seed <= 150; seed++ {
				s := simulate(level, seed, opponent, DefaultConfig().MatchDuration+time.Second)
				total.matches += s.matches
				total.botWins += s.botWins
				total.humanWins += s.humanWins
				total.draws += s.draws
				total.timeouts += s.timeouts
				total.selfDeaths += s.selfDeaths
				total.otherDeaths += s.otherDeaths
				total.bombs += s.bombs
				total.kills += s.kills
				total.hits += s.hits
				total.botTime += s.botTime
			}
			minutes := total.botTime.Minutes()
			t.Logf("%-6s vs %-6s: wins %3d losses %3d draws %2d timeouts %3d | hits dealt %.2f/min | self-deaths %.2f/min deaths by rival %.2f/min | bombs %.1f/min",
				level, opponent, total.botWins, total.humanWins, total.draws, total.timeouts,
				float64(total.hits)/minutes, float64(total.selfDeaths)/minutes, float64(total.otherDeaths)/minutes, float64(total.bombs)/minutes)
		}
	}
}

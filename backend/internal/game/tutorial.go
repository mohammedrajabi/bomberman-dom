package game

import (
	"fmt"
	"strings"
	"time"
)

// Tutorial stages are ordinary matches on hand-drawn layouts: the learner
// (spawn 0) plays against a training dummy that never moves. Until the final
// stage the dummy waits in a walled pocket where no flame or wall can reach it,
// so nothing but the final lesson can end the match.
//
// Layout legend: '#' wall, '.' empty, 'c' crate, 'P' learner start, 'D' dummy,
// digits 1-8 one power-up each (see tutorialItems). Every layout keeps the
// standard border and pillars.
var tutorialLayouts = map[string][]string{
	"basics": {
		"###############",
		"#P....ccc.....#",
		"#.#.#.#.#.#.#.#",
		"#.............#",
		"#.#.#.#.#.#.#.#",
		"#.............#",
		"#.#.#.#.#.#.#.#",
		"#.............#",
		"#.#.#.#.#.#.#.#",
		"#.............#",
		"#.#.#.#.#.#.###",
		"#...........#D#",
		"###############",
	},
	"powerups": {
		"###############",
		"#P.1.2.3.4.5..#",
		"#.#.#.#.#.#.#.#",
		"#............6#",
		"#.#.#.#.#.#.#.#",
		"#............7#",
		"#.#.#.#.#.#.#.#",
		"#............8#",
		"#.#.#.#.#.#.#.#",
		"#.............#",
		"#.#.#.#.#.#.###",
		"#...........#D#",
		"###############",
	},
	"sudden": {
		"###############",
		"#.............#",
		"#.#.#.#.#.#.#.#",
		"#.............#",
		"#.#.#.#.#.#.#.#",
		"#.....c.c.....#",
		"#.#.#.#P#.#.#.#",
		"#.....c.c.....#",
		"#.#.#.#.#.#.#.#",
		"#.............#",
		"#.#.#.#.#.#.###",
		"#...........#D#",
		"###############",
	},
	"victory": {
		"###############",
		"#P..c.....c...#",
		"#.#.#.#.#.#.#.#",
		"#c...........c#",
		"#.#.#.#.#.#.#.#",
		"#...c..D..c...#",
		"#.#.#.#.#.#.#.#",
		"#c...........c#",
		"#.#.#.#.#.#.#.#",
		"#...c.....c...#",
		"#.#.#.#.#.#.#.#",
		"#.............#",
		"###############",
	},
}

// One of every power-up, in the order the powerups stage lays them out.
var tutorialItems = map[byte]string{
	'1': "bomb", '2': "flame", '3': "speed", '4': "extra-life",
	'5': "bomb-push", '6': "bomb-pass", '7': "block-pass", '8': "detonator",
}

// TutorialStages lists the layouts in lesson order.
var TutorialStages = []string{"basics", "powerups", "sudden", "victory"}

// NewTutorial builds one tutorial stage for a single learner. The learner can
// lose lives but is never eliminated, so a lesson cannot dead-end.
func NewTutorial(id string, learner Identity, stage string, now time.Time) *Game {
	rows, ok := tutorialLayouts[stage]
	if !ok {
		panic("unknown tutorial stage " + stage)
	}
	dummy := Identity{ID: id + "/dummy", Nickname: "Target", SkinID: "relay", Connected: true}
	g := New(id, "starlight", []Identity{learner, dummy}, now, 0)
	g.mode, g.training, g.clock = "tutorial", true, nil
	g.Arena = Arena{Columns: Columns, Rows: Rows, Tiles: make([]Tile, Columns*Rows)}
	for y, row := range rows {
		if len(row) != Columns || len(rows) != Rows {
			panic(fmt.Sprintf("tutorial stage %s has the wrong size", stage))
		}
		for x := range Columns {
			tile := Empty
			switch c := row[x]; {
			case c == '#':
				tile = Wall
			case c == 'c':
				tile = Block
			case c == 'P':
				g.place(g.players[0], x, y)
			case c == 'D':
				g.place(g.players[1], x, y)
			case tutorialItems[c] != "":
				g.items = append(g.items, Powerup{ID: g.entityID("powerup"), Type: tutorialItems[c], Cell: Cell{x, y}, ActiveAt: now.UnixMilli()})
			case c != '.':
				panic(fmt.Sprintf("tutorial stage %s: unknown tile %q", stage, c))
			}
			g.Arena.Tiles[y*Columns+x] = tile
		}
	}
	bot := g.players[1]
	bot.AI, bot.Team = true, "dummy"
	if stage == "victory" {
		bot.Lives = 1 // One clean hit wins the lesson.
	}
	if all := strings.Join(rows, ""); strings.Count(all, "D") != 1 || strings.Count(all, "P") != 1 {
		panic("tutorial stage needs exactly one learner and one dummy")
	}
	return g
}

func (g *Game) place(p *Player, x, y int) {
	p.home = Point{float64(x) + .5, float64(y) + .5}
	p.X, p.Y = p.home.X, p.home.Y
}

// StartSuddenDeathDemo runs a short sudden death: the announcement after
// lead, then the outer ring closes over a few seconds. The dummy's pocket is
// skipped. As in a real match the clock reads 1:00 when sudden death begins,
// so it never runs out during the demo; callers end it with StopClock.
func (g *Game) StartSuddenDeathDemo(now time.Time, lead, span time.Duration) *MatchClock {
	dummy := g.players[1]
	skip := Cell{int(dummy.X), int(dummy.Y)}
	var ring []Cell
	for _, c := range spiral() {
		if (c.X == 1 || c.Y == 1 || c.X == Columns-2 || c.Y == Rows-2) && c != skip && !g.Arena.Solid(c.X, c.Y) {
			ring = append(ring, c)
		}
	}
	g.nextClosing, g.suddenDeath = 0, false
	g.clock = &MatchClock{EndsAt: now.Add(lead + MatchDuration - SuddenDeath).UnixMilli(), SuddenDeathAt: now.Add(lead).UnixMilli(), Closing: []Closing{}}
	start := now.Add(lead + suddenGrace)
	gap := span / time.Duration(max(1, len(ring)))
	for i, c := range ring {
		g.clock.Closing = append(g.clock.Closing, Closing{c, start.Add(time.Duration(i) * gap).UnixMilli()})
	}
	return g.clockSnapshot()
}

// ClosingDone reports whether every scheduled wall has landed.
func (g *Game) ClosingDone() bool { return g.clock != nil && g.nextClosing >= len(g.clock.Closing) }

// StopClock ends a tutorial demo clock; closed walls stay closed.
func (g *Game) StopClock() { g.clock = nil }

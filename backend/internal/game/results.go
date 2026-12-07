package game

import (
	"sort"
	"time"
)

type Standing struct {
	Identity
	Team       string     `json:"team,omitempty"`
	AI         bool       `json:"ai,omitempty"`
	Rank       int        `json:"rank"`
	Lives      int        `json:"lives"`
	Eliminated bool       `json:"eliminated"`
	Stats      Statistics `json:"stats"`
}

type Result struct {
	Mode        string `json:"mode"`
	Difficulty  string `json:"difficulty,omitempty"`
	WinningSide string `json:"winningSide,omitempty"`
	MatchID     string `json:"matchId"`
	WinnerID    string `json:"winnerId"`
	Draw        bool   `json:"draw"`
	// Reason is "time" when the clock ran out; otherwise elimination ended it.
	Reason    string     `json:"reason,omitempty"`
	EndedAt   int64      `json:"endedAt"`
	Standings []Standing `json:"standings"`
}

func (g *Game) Result() *Result { return g.result }

func (g *Game) activeCount() int {
	count := 0
	for _, p := range g.players {
		if !p.Eliminated && !p.PermanentlyDisconnected {
			count++
		}
	}
	return count
}

// ResolveResult runs only after all damage/forfeits for the step are applied.
func (g *Game) ResolveResult(now time.Time) {
	if g.result != nil {
		return
	}
	for _, p := range g.players {
		if p.PermanentlyDisconnected && !p.Eliminated {
			g.eliminate(p, "disconnected", now)
		}
	}
	active := g.activeCount()
	timeUp := g.timeUp(now)
	if !timeUp && active > 1 && (g.brain == nil || !g.brain.player.Eliminated) {
		return
	}
	result := &Result{Mode: g.mode, MatchID: g.ID, Draw: active == 0, EndedAt: now.UnixMilli(), Standings: []Standing{}}
	// Survivors outrank the eliminated; among survivors, more lives rank higher.
	ahead := func(p *Player) int {
		rank := 1
		for _, other := range g.players {
			if p.Eliminated && (!other.Eliminated || other.eliminatedAt > p.eliminatedAt) ||
				!p.Eliminated && !other.Eliminated && other.Lives > p.Lives {
				rank++
			}
		}
		return rank
	}
	humansAhead := false
	if timeUp && active > 1 {
		result.Reason = "time"
		if g.brain != nil {
			// Sides compare their best survivor's lives; equal lives is a draw.
			best := 0
			for _, p := range g.players {
				if !p.AI && !p.Eliminated {
					best = max(best, p.Lives)
				}
			}
			bot := g.brain.player
			humansAhead = !bot.Eliminated && best > bot.Lives
			result.Draw = !bot.Eliminated && best == bot.Lives
		} else {
			leaders := 0
			for _, p := range g.players {
				if !p.Eliminated && ahead(p) == 1 {
					leaders++
				}
			}
			result.Draw = leaders > 1
		}
	}
	for _, p := range g.players {
		if !p.Eliminated && g.brain == nil && !result.Draw && ahead(p) == 1 {
			result.WinnerID = p.ID
		}
	}
	if g.brain != nil {
		result.Difficulty = g.brain.difficulty
		switch {
		case result.Draw:
			result.WinningSide = "draw"
		case g.brain.player.Eliminated || humansAhead:
			result.WinningSide = "humans"
		default:
			result.WinningSide = "ai"
			result.WinnerID = g.brain.player.ID
		}
	}
	for _, p := range g.players {
		rank := ahead(p)
		if g.brain != nil {
			rank = 1
			if !result.Draw && p.Team != result.WinningSide {
				rank = 2
			}
		}
		result.Standings = append(result.Standings, Standing{Team: p.Team, AI: p.AI, Identity: p.Identity, Rank: rank, Lives: p.Lives, Eliminated: p.Eliminated, Stats: p.Stats})
		p.Moving, p.inputMoving = false, false
		p.Held, p.pending = false, nil
	}
	sort.SliceStable(result.Standings, func(i, j int) bool { return result.Standings[i].Rank < result.Standings[j].Rank })
	g.result = result
	g.stateSequence++
}

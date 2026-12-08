package lobby

import (
	"encoding/json"
	"fmt"
	"reflect"
	"sync"
	"testing"
	"time"

	"bomberman-dom/backend/internal/game"
)

func endedLobby(t *testing.T) (*Manager, []*testPeer, time.Time) {
	t.Helper()
	m, peers, now := activeLobby(t)
	quickCombat(m)
	m.mapID = "frost"
	m.game.MapID = "frost"
	for i := 0; i < 3; i++ {
		now = selfEliminate(t, m, peers[i], now)
	}
	if m.game.Result() == nil {
		t.Fatal("match did not end")
	}
	return m, peers, now
}
func vote(m *Manager, peer *testPeer, id string, yes bool, now time.Time) {
	command(m, peer, "game.rematch_vote", map[string]any{"matchId": id, "playAgain": yes}, now)
}
func TestRematchVoteCountsAndReset(t *testing.T) {
	for votes := 0; votes <= 4; votes++ {
		t.Run(fmt.Sprint(votes), func(t *testing.T) {
			m, peers, now := endedLobby(t)
			old := m.game.Started()
			// A newly generated map must restore the guaranteed spawn route.
			m.game.Arena.Tiles[game.Columns+1] = game.Block
			deadline := m.rematchDeadline
			if deadline.UnixMilli() != old.Result.EndedAt+(FinalePeriod+RematchPeriod).Milliseconds() {
				t.Fatal("wrong deadline")
			}
			for i := 0; i < votes; i++ {
				vote(m, peers[i], old.ID, true, now)
				if i < 3 {
					vote(m, peers[i], old.ID, true, now)
					if got := len(stateOf(m, now).ReturnedPlayerIDs); got != i+1 {
						t.Fatal("duplicate vote", got)
					}
				}
			}
			if votes < 4 {
				m.Tick(deadline.Add(-time.Nanosecond))
				if m.game == nil {
					t.Fatal("ended before deadline")
				}
				for _, peer := range peers {
					var state State
					json.Unmarshal(peer.last(t, "lobby.state"), &state)
					if len(state.ReturnedPlayerIDs) != votes || state.RematchDeadline != deadline.UnixMilli() {
						t.Fatal("unsynchronized votes/deadline", state)
					}
				}
				m.Tick(deadline)
				now = deadline
			}
			if votes < 2 {
				if len(m.players) != 0 || m.game != nil || m.rematching {
					t.Fatal("failed to release insufficient voters")
				}
				for _, peer := range peers {
					peer.last(t, "session.left")
				}
				return
			}
			state := stateOf(m, now)
			if state.Status != "countdown" || len(state.Players) != votes || !state.Rematching ||
				state.CountdownDeadline != now.Add(CountdownPeriod).UnixMilli() || state.RematchDeadline != 0 {
				t.Fatal("incorrect rematch roster/countdown", state)
			}
			if state.MapID != "frost" {
				t.Fatal("theme lost")
			}
			for i := votes; i < 4; i++ {
				peers[i].last(t, "session.left")
			}
			outsider := &testPeer{}
			command(m, outsider, "session.join", map[string]string{"nickname": "Outsider", "skinId": "pink"}, now)
			checkCode(t, outsider, "session.rejected", "match_started")
			start := time.UnixMilli(state.CountdownDeadline)
			m.Tick(start)
			fresh := m.game.Started()
			if fresh.ID == old.ID || fresh.Result != nil || fresh.Tick != 0 || fresh.MapRevision != 0 ||
				len(fresh.Bombs)+len(fresh.Flames)+len(fresh.Powerups)+len(fresh.DestroyedBlocks) != 0 {
				t.Fatal("old match state retained", fresh)
			}
			if reflect.DeepEqual(fresh.Arena.Tiles, old.Arena.Tiles) || fresh.Arena.Tiles[game.Columns+1] != game.Empty {
				t.Fatal("map was reused")
			}
			for i, p := range fresh.Players {
				if p.ID != old.Players[i].ID || p.Lives != 3 || p.Eliminated || p.Respawning || p.Moving ||
					p.Speed != 3 || p.BombCapacity != 1 || p.FlameRange != 2 || p.Sequence != 0 ||
					p.ProcessedSequence != 0 || p.InvincibleUntil != 0 || p.Stats != (game.Statistics{}) {
					t.Fatal("player not reset", p)
				}
			}
			vote(m, peers[0], old.ID, true, start)
			checkCode(t, peers[0], "server.error", "wrong_match")
			command(m, peers[0], "game.input", map[string]any{"matchId": old.ID, "sequence": 999, "moving": true, "direction": "right"}, start)
			checkCode(t, peers[0], "server.error", "wrong_match")
		})
	}
}
func TestRematchWithdrawalExitAndEarlyUnanimity(t *testing.T) {
	m, peers, now := endedLobby(t)
	id := m.game.ID
	vote(m, peers[0], id, true, now)
	vote(m, peers[0], id, false, now)
	if len(m.returned) != 0 {
		t.Fatal("withdrawal lost")
	}
	vote(m, peers[0], id, true, now)
	command(m, peers[0], "session.leave", map[string]any{}, now)
	if len(m.returned) != 0 || len(m.players) != 3 {
		t.Fatal("exit retained vote/slot")
	}
	peers[0].last(t, "session.left")
	for _, peer := range peers[1:] {
		vote(m, peer, id, true, now)
	}
	if m.game != nil || !m.rematching || len(m.players) != 3 || m.countdown != now.Add(CountdownPeriod) {
		t.Fatal("three-way unanimity failed")
	}
}
func TestRematchDisconnectResumeAndDeadline(t *testing.T) {
	m, peers, now := endedLobby(t)
	id, deadline := m.game.ID, m.rematchDeadline
	var token map[string]string
	json.Unmarshal(peers[0].last(t, "session.accepted"), &token)
	vote(m, peers[0], id, true, now)
	m.Disconnect(peers[0], now)
	if len(m.returned) != 0 {
		t.Fatal("disconnected vote retained")
	}
	resumed := &testPeer{}
	command(m, resumed, "session.resume", token, now.Add(time.Second))
	var restored State
	json.Unmarshal(resumed.last(t, "lobby.state"), &restored)
	if restored.RematchDeadline != deadline.UnixMilli() || len(restored.ReturnedPlayerIDs) != 0 {
		t.Fatal("resume restarted vote window")
	}
	vote(m, resumed, id, true, now.Add(time.Second))
	vote(m, peers[1], id, true, now.Add(time.Second))
	m.Disconnect(resumed, now.Add(2*time.Second))
	m.Tick(deadline)
	if len(m.players) != 0 || m.game != nil {
		t.Fatal("disconnected session extended voting")
	}
	expired := &testPeer{}
	command(m, expired, "session.resume", token, deadline)
	checkCode(t, expired, "session.rejected", "invalid_session")
}
func TestRematchTwoRemainingUnanimityAndCountdownLeave(t *testing.T) {
	m, peers, now := endedLobby(t)
	id := m.game.ID
	for _, peer := range peers[2:] {
		command(m, peer, "session.leave", map[string]any{}, now)
	}
	for _, peer := range peers[:2] {
		vote(m, peer, id, true, now)
	}
	if !m.rematching || m.countdown != now.Add(CountdownPeriod) {
		t.Fatal("two-way unanimity failed")
	}
	command(m, peers[0], "session.leave", map[string]any{}, now)
	if len(m.players) != 0 {
		t.Fatal("stranded single rematch participant")
	}
	peers[1].last(t, "session.left")
}

func TestLastResultsParticipantReturnsHomeImmediately(t *testing.T) {
	for _, voted := range []bool{false, true} {
		t.Run(fmt.Sprint(voted), func(t *testing.T) {
			m, peers, now := endedLobby(t)
			id, deadline := m.game.ID, m.rematchDeadline
			var credentials map[string]string
			json.Unmarshal(peers[0].last(t, "session.accepted"), &credentials)
			vote(m, peers[0], id, voted, now)
			for _, peer := range peers[2:] {
				command(m, peer, "session.leave", map[string]any{}, now)
			}
			if len(m.players) != 2 || m.game == nil || m.rematchDeadline != deadline {
				t.Fatal("two participants must keep the existing voting window")
			}
			command(m, peers[1], "session.leave", map[string]any{}, now)
			if !now.Before(deadline) {
				t.Fatal("test must resolve before the voting deadline")
			}
			if len(m.players) != 0 || m.game != nil || m.match != nil ||
				len(m.returned) != 0 || !m.rematchDeadline.IsZero() ||
				!m.countdown.IsZero() || m.rematching {
				t.Fatal("last participant or rematch state was retained")
			}
			var left struct {
				Reason string `json:"reason"`
			}
			json.Unmarshal(peers[0].last(t, "session.left"), &left)
			if left.Reason != "rematch_not_joined" {
				t.Fatal("client was not told to return home")
			}
			var state State
			json.Unmarshal(peers[0].last(t, "lobby.state"), &state)
			if state.PlayerCount != 0 || state.RematchDeadline != 0 || len(state.ReturnedPlayerIDs) != 0 {
				t.Fatal("cleanup was not synchronized", state)
			}
			expired := &testPeer{}
			command(m, expired, "session.resume", credentials, now)
			checkCode(t, expired, "session.rejected", "invalid_session")
		})
	}
}

func TestRematchVoteValidation(t *testing.T) {
	m, peers, now := endedLobby(t)
	for _, value := range []any{nil, "yes", 1} {
		command(m, peers[0], "game.rematch_vote", map[string]any{"matchId": m.game.ID, "playAgain": value}, now)
		checkCode(t, peers[0], "server.error", "invalid_payload")
	}
	if len(m.returned) != 0 {
		t.Fatal("invalid vote accepted")
	}
}

func TestConcurrentRematchVotes(t *testing.T) {
	m, peers, now := endedLobby(t)
	id := m.game.ID
	var group sync.WaitGroup
	for _, peer := range peers {
		group.Add(1)
		go func(p *testPeer) {
			defer group.Done()
			vote(m, p, id, true, now)
		}(peer)
	}
	group.Wait()
	if m.game != nil || !m.rematching || len(m.players) != 4 || m.countdown != now.Add(CountdownPeriod) {
		t.Fatal("concurrent votes did not produce one shared countdown")
	}
}

func TestRematchResetsCollectedUpgradeCapacity(t *testing.T) {
	m, peers, now := activeLobby(t)
	roster := make([]game.Identity, 0, 4)
	for _, p := range m.players {
		roster = append(roster, p.Player)
	}
	cfg := game.DefaultConfig()
	cfg.Capacity, cfg.Range = 4, 5
	m.game = game.NewWithConfig(m.match.ID, m.mapID, roster, now, 4, cfg)
	quickCombat(m)
	for i := 0; i < 3; i++ {
		now = selfEliminate(t, m, peers[i], now)
	}
	oldID := m.game.ID
	if p := m.game.Started().Players[3]; p.BombCapacity < 4 || p.FlameRange < 5 {
		t.Fatal("test did not establish upgraded player stats")
	}
	for _, peer := range peers {
		vote(m, peer, oldID, true, now)
	}
	m.Tick(m.countdown)
	for _, p := range m.game.Started().Players {
		if p.BombCapacity != 1 || p.FlameRange != 2 || p.Speed != 3 || p.Lives != 3 {
			t.Fatal("upgrades survived rematch", p)
		}
	}
}

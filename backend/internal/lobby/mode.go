package lobby

import "time"

func (m *Manager) configure(peer Peer, p *member, event, mode, difficulty string, now time.Time) bool {
	if p == nil || p != m.players[0] {
		failure(peer, "server.error", "not_leader", "Only the lobby leader may configure or start this mode.")
		return false
	}
	if m.match != nil || m.rematching {
		failure(peer, "server.error", "match_started", "Match settings are locked.")
		return false
	}
	if event == "lobby.start_solo" {
		if m.mode != "solo" || len(m.players) != 1 {
			failure(peer, "server.error", "invalid_roster", "Solo requires exactly one registered human.")
			return false
		}
		if m.countdown.IsZero() {
			m.countdown = now.Add(CountdownPeriod)
		}
		return true
	}
	if (mode != "ffa" && mode != "solo" && mode != "coop") || (difficulty != "easy" && difficulty != "normal" && difficulty != "hard") {
		failure(peer, "server.error", "invalid_mode", "Choose a listed mode and difficulty.")
		return false
	}
	if m.mode != mode {
		m.countdown = time.Time{}
		m.waiting = time.Time{} // Restarts once the new mode's roster is valid.
	}
	m.mode, m.difficulty = mode, difficulty
	return true
}

// returnToLobby clears a finished solo or co-op match once every player has returned.
func (m *Manager) returnToLobby() {
	m.game = nil
	m.match = nil
	clear(m.returned)
	m.resultAnnounced = false
	m.rematchDeadline = time.Time{}
	m.waiting = time.Time{} // advance restarts it for a valid roster.
}

package lobby

import "time"

// Reuse the normal lobby countdown and game constructor with a frozen voter roster.
func (m *Manager) finishRematch(now time.Time) {
	selected := make(map[string]bool)
	for _, p := range m.players {
		if p.Connected && m.returned[p.ID] {
			selected[p.ID] = true
		}
	}
	if len(selected) < 2 {
		clear(selected)
	}
	for _, p := range append([]*member(nil), m.players...) {
		if selected[p.ID] {
			continue
		}
		m.remove(p)
		if p.peer != nil {
			p.peer.Send("session.left", map[string]any{"left": true, "reason": "rematch_not_joined"})
		}
	}
	m.match, m.game = nil, nil
	m.returned, m.resultAnnounced = make(map[string]bool), false
	m.rematchDeadline, m.countdown = time.Time{}, time.Time{}
	m.rematching = len(selected) >= 2
	m.waiting = now // Selected players use the existing ten-second start countdown.
}

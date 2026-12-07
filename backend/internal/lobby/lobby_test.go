package lobby

import (
	"encoding/json"
	"fmt"
	"strings"
	"sync"
	"testing"
	"time"

	"bomberman-dom/backend/internal/session"
)

type recorded struct {
	event   string
	payload json.RawMessage
}
type testPeer struct {
	mu     sync.Mutex
	events []recorded
	closed bool
}

func (p *testPeer) Active() bool { p.mu.Lock(); defer p.mu.Unlock(); return !p.closed }

func (p *testPeer) Send(event string, value any) {
	p.mu.Lock()
	defer p.mu.Unlock()
	data, err := json.Marshal(value)
	if err != nil {
		panic(err)
	}
	p.events = append(p.events, recorded{event, data})
}
func (p *testPeer) Replaced() { p.mu.Lock(); defer p.mu.Unlock(); p.closed = true }
func (p *testPeer) last(t *testing.T, event string) json.RawMessage {
	t.Helper()
	p.mu.Lock()
	defer p.mu.Unlock()
	for i := len(p.events) - 1; i >= 0; i-- {
		if p.events[i].event == event {
			return p.events[i].payload
		}
	}
	t.Fatalf("missing event %s", event)
	return nil
}
func command(m *Manager, p *testPeer, event string, payload any, now time.Time) {
	raw, _ := json.Marshal(payload)
	m.Handle(p, event, raw, now)
}

var epoch = time.Date(2026, 11, 27, 0, 0, 0, 0, time.UTC)
var testSkins = []string{"red", "blue", "green", "yellow", "purple", "pink"}

func join(m *Manager, i int, now time.Time) *testPeer {
	p := &testPeer{}
	command(m, p, "session.join", map[string]string{"nickname": fmt.Sprintf("Player%d", i), "skinId": testSkins[i]}, now)
	return p
}
func stateOf(m *Manager, now time.Time) State {
	m.mu.Lock()
	defer m.mu.Unlock()
	return m.snapshot(now)
}
func checkCode(t *testing.T, p *testPeer, event, code string) {
	t.Helper()
	var result struct{ Code string }
	_ = json.Unmarshal(p.last(t, event), &result)
	if result.Code != code {
		t.Fatalf("want code %s, got %s", code, result.Code)
	}
}

func TestRegistrationAndReservations(t *testing.T) {
	m := New()
	first := join(m, 0, epoch)
	var accepted struct{ PlayerID, Token string }
	_ = json.Unmarshal(first.last(t, "session.accepted"), &accepted)
	if len(accepted.Token) != 64 || accepted.PlayerID == "" {
		t.Fatal("missing private credentials")
	}
	cases := []struct{ name, nick, skin, code string }{
		{"case insensitive", "player0", "blue", "nickname_taken"},
		{"skin", "Other", "red", "skin_taken"},
		{"short", " a ", "blue", "invalid_nickname"},
		{"long", strings.Repeat("a", 17), "blue", "invalid_nickname"},
		{"control", "A\nB", "blue", "invalid_nickname"},
		{"skin unknown", "Other", "black", "invalid_skin"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			p := &testPeer{}
			command(m, p, "session.join", map[string]string{"nickname": tc.nick, "skinId": tc.skin}, epoch)
			checkCode(t, p, "session.rejected", tc.code)
		})
	}
	command(m, first, "session.join", map[string]string{}, epoch)
	checkCode(t, first, "session.rejected", "already_joined")
	for i := 1; i < 4; i++ {
		join(m, i, epoch)
	}
	extra := join(m, 4, epoch)
	checkCode(t, extra, "session.rejected", "lobby_full")
	state := stateOf(m, epoch)
	if state.PlayerCount != 4 || state.LeaderID != accepted.PlayerID || state.ConnectedCount != 4 {
		t.Fatalf("bad state: %+v", state)
	}
	if strings.Contains(string(first.last(t, "lobby.state")), accepted.Token) {
		t.Fatal("session token leaked")
	}
}

func TestProfileAndLeadership(t *testing.T) {
	m := New()
	a := join(m, 0, epoch)
	b := join(m, 1, epoch)
	command(m, a, "profile.update", map[string]string{"nickname": "  New Name  ", "skinId": "pink"}, epoch)
	if p := stateOf(m, epoch).Players[0]; p.Nickname != "New Name" || p.SkinID != "pink" {
		t.Fatalf("profile not updated: %+v", p)
	}
	command(m, a, "profile.update", map[string]string{"nickname": "player1", "skinId": "green"}, epoch)
	checkCode(t, a, "server.error", "nickname_taken")
	command(m, a, "profile.update", map[string]string{"nickname": "Valid", "skinId": "blue"}, epoch)
	checkCode(t, a, "server.error", "skin_taken")
	command(m, b, "lobby.map_select", map[string]string{"mapId": "frost"}, epoch)
	checkCode(t, b, "server.error", "not_leader")
	command(m, a, "lobby.map_select", map[string]string{"mapId": "space"}, epoch)
	checkCode(t, a, "server.error", "invalid_map")
	command(m, a, "lobby.map_select", map[string]string{"mapId": "candy"}, epoch)
	if stateOf(m, epoch).MapID != "candy" {
		t.Fatal("map not synchronized")
	}
	command(m, a, "session.leave", map[string]any{}, epoch)
	state := stateOf(m, epoch)
	if state.PlayerCount != 1 || state.LeaderID != state.Players[0].ID || state.Players[0].SkinID != "blue" {
		t.Fatal("leadership not transferred")
	}
	command(m, a, "profile.update", map[string]any{}, epoch)
	checkCode(t, a, "server.error", "not_registered")
	command(m, a, "session.join", map[string]string{"nickname": "New Name", "skinId": "pink"}, epoch)
	a.last(t, "session.accepted")
}

func TestChatValidationHistoryAndIdentity(t *testing.T) {
	m := New()
	a := join(m, 0, epoch)
	b := join(m, 1, epoch)
	for _, text := range []string{"", " \t\n", strings.Repeat("界", 301)} {
		command(m, a, "chat.send", map[string]string{"text": text}, epoch)
		checkCode(t, a, "server.error", "invalid_chat")
	}
	command(m, a, "chat.send", map[string]string{"text": " <b>Hello</b> ", "nickname": "Imposter", "playerId": "forged"}, epoch)
	var message ChatMessage
	_ = json.Unmarshal(b.last(t, "chat.message"), &message)
	if message.Nickname != "Player0" || message.PlayerID != stateOf(m, epoch).Players[0].ID || message.Text != "<b>Hello</b>" || message.Timestamp != epoch.UnixMilli() || message.ID == "" {
		t.Fatalf("invalid chat identity: %+v", message)
	}
	command(m, a, "chat.send", map[string]string{"text": "Too fast"}, epoch.Add(time.Millisecond))
	checkCode(t, a, "server.error", "rate_limited")
	for i := 1; i <= 55; i++ {
		command(m, a, "chat.send", map[string]string{"text": fmt.Sprint(i)}, epoch.Add(time.Duration(i)*time.Second))
	}
	// Keep time monotonic: the match may have started by this point, but chat history is retained.
	observer := &testPeer{}
	var credentials map[string]string
	_ = json.Unmarshal(a.last(t, "session.accepted"), &credentials)
	command(m, observer, "session.resume", credentials, epoch.Add(55*time.Second))
	var history struct{ Messages []ChatMessage }
	_ = json.Unmarshal(observer.last(t, "chat.history"), &history)
	if len(history.Messages) != HistoryLimit || history.Messages[0].Text != "6" || history.Messages[49].Text != "55" {
		t.Fatalf("incorrect bounded history: %+v", history)
	}
	for i := 1; i < len(history.Messages); i++ {
		if history.Messages[i].Timestamp <= history.Messages[i-1].Timestamp {
			t.Fatal("history not chronological")
		}
	}
}

func TestWaitingAndCountdown(t *testing.T) {
	t.Run("two wait twenty then count ten", func(t *testing.T) {
		m := New()
		join(m, 0, epoch)
		join(m, 1, epoch.Add(time.Second))
		m.Tick(epoch.Add(20 * time.Second))
		if stateOf(m, epoch).Status != "waiting" {
			t.Fatal("countdown started early")
		}
		m.Tick(epoch.Add(21 * time.Second))
		state := stateOf(m, epoch)
		if state.Status != "countdown" || state.CountdownDeadline != epoch.Add(31*time.Second).UnixMilli() {
			t.Fatalf("bad deadline %+v", state)
		}
		m.Tick(epoch.Add(30 * time.Second))
		if stateOf(m, epoch).Status != "countdown" {
			t.Fatal("match started early")
		}
		m.Tick(epoch.Add(31 * time.Second))
		if stateOf(m, epoch).Status != "started" {
			t.Fatal("match did not start")
		}
	})
	t.Run("four skip wait", func(t *testing.T) {
		m := New()
		for i := range 4 {
			join(m, i, epoch.Add(time.Duration(i)*time.Second))
		}
		if state := stateOf(m, epoch); state.CountdownDeadline != epoch.Add(13*time.Second).UnixMilli() {
			t.Fatalf("fourth player did not trigger countdown %+v", state)
		}
	})
	t.Run("waiting period starts only when a second player joins", func(t *testing.T) {
		m := New()
		join(m, 0, epoch)
		m.Tick(epoch.Add(40 * time.Second))
		if state := stateOf(m, epoch); state.Status != "waiting" || state.WaitingDeadline != 0 {
			t.Fatalf("single player started a timer %+v", state)
		}
		b := join(m, 1, epoch.Add(45*time.Second))
		if state := stateOf(m, epoch); state.WaitingDeadline != epoch.Add(65*time.Second).UnixMilli() || state.CountdownDeadline != 0 {
			t.Fatalf("second player did not start a full waiting period %+v", state)
		}
		command(m, b, "session.leave", map[string]any{}, epoch.Add(50*time.Second))
		if stateOf(m, epoch).WaitingDeadline != 0 {
			t.Fatal("waiting period kept running for a lone player")
		}
		join(m, 2, epoch.Add(60*time.Second))
		m.Tick(epoch.Add(79 * time.Second))
		if stateOf(m, epoch).Status != "waiting" {
			t.Fatal("waiting period did not restart in full")
		}
		m.Tick(epoch.Add(80 * time.Second))
		if stateOf(m, epoch).CountdownDeadline != epoch.Add(90*time.Second).UnixMilli() {
			t.Fatal("countdown did not follow the restarted waiting period")
		}
	})
	t.Run("disconnect cancels and reconnect restarts full countdown", func(t *testing.T) {
		m := New()
		join(m, 0, epoch)
		b := join(m, 1, epoch)
		var credentials map[string]string
		_ = json.Unmarshal(b.last(t, "session.accepted"), &credentials)
		m.Tick(epoch.Add(20 * time.Second))
		m.Disconnect(b, epoch.Add(25*time.Second))
		if state := stateOf(m, epoch); state.Status != "waiting" || state.CountdownDeadline != 0 || state.PlayerCount != 2 || state.ConnectedCount != 1 {
			t.Fatalf("countdown not cancelled %+v", state)
		}
		m.Tick(epoch.Add(30 * time.Second))
		if stateOf(m, epoch).Match != nil {
			t.Fatal("cancelled timer started match")
		}
		command(m, &testPeer{}, "session.resume", credentials, epoch.Add(31*time.Second))
		if stateOf(m, epoch).CountdownDeadline != epoch.Add(41*time.Second).UnixMilli() {
			t.Fatal("countdown not restarted")
		}
	})
}

func TestReconnectExpiryAndTakeover(t *testing.T) {
	m := New()
	a := join(m, 0, epoch)
	join(m, 1, epoch)
	var credentials map[string]string
	_ = json.Unmarshal(a.last(t, "session.accepted"), &credentials)
	originalID := stateOf(m, epoch).LeaderID
	replacement := &testPeer{}
	command(m, replacement, "session.resume", credentials, epoch.Add(time.Second))
	if !a.closed {
		t.Fatal("previous socket was not closed")
	}
	m.Disconnect(a, epoch.Add(2*time.Second))
	if !stateOf(m, epoch).Players[0].Connected {
		t.Fatal("stale disconnect removed resumed player")
	}
	m.Disconnect(replacement, epoch.Add(3*time.Second))
	command(m, &testPeer{}, "session.join", map[string]string{"nickname": "Other", "skinId": "red"}, epoch.Add(4*time.Second))
	m.Tick(epoch.Add(32 * time.Second))
	if stateOf(m, epoch).LeaderID != originalID {
		t.Fatal("leader removed before grace expired")
	}
	resumed := &testPeer{}
	command(m, resumed, "session.resume", credentials, epoch.Add(32*time.Second))
	if stateOf(m, epoch).LeaderID != originalID || !stateOf(m, epoch).Players[0].Connected {
		t.Fatal("session not preserved")
	}
	m.Disconnect(resumed, epoch.Add(33*time.Second))
	m.Tick(epoch.Add(63 * time.Second))
	if state := stateOf(m, epoch); state.PlayerCount != 1 || state.LeaderID == originalID {
		t.Fatalf("session not expired %+v", state)
	}
	bad := &testPeer{}
	command(m, bad, "session.resume", credentials, epoch.Add(63*time.Second))
	checkCode(t, bad, "session.rejected", "invalid_session")
	command(m, bad, "session.join", map[string]string{"nickname": "Player0", "skinId": "red"}, epoch.Add(63*time.Second))
	bad.last(t, "session.accepted")
}

func TestFrozenRosterAndEmptyReset(t *testing.T) {
	m := New()
	peers := []*testPeer{}
	for i := range 4 {
		peers = append(peers, join(m, i, epoch))
	}
	command(m, peers[0], "lobby.map_select", map[string]string{"mapId": "frost"}, epoch)
	m.Tick(epoch.Add(10 * time.Second))
	frozen := stateOf(m, epoch).Match
	if frozen == nil || len(frozen.Players) != 4 || frozen.MapID != "frost" {
		t.Fatal("match not frozen")
	}
	command(m, peers[0], "profile.update", map[string]string{"nickname": "Changed", "skinId": "pink"}, epoch.Add(11*time.Second))
	checkCode(t, peers[0], "server.error", "match_started")
	command(m, peers[0], "lobby.map_select", map[string]string{"mapId": "candy"}, epoch.Add(11*time.Second))
	checkCode(t, peers[0], "server.error", "match_started")
	extra := join(m, 4, epoch.Add(11*time.Second))
	checkCode(t, extra, "session.rejected", "match_started")
	for _, p := range peers {
		command(m, p, "session.leave", map[string]any{}, epoch.Add(12*time.Second))
	}
	if frozen.MapID != "frost" || frozen.Players[0].Nickname != "Player0" || len(frozen.Players) != 4 {
		t.Fatal("frozen roster mutated")
	}
	if state := stateOf(m, epoch); state.PlayerCount != 0 || state.Match != nil || state.MapID != "starlight" {
		t.Fatalf("empty lobby not reset %+v", state)
	}
	join(m, 0, epoch.Add(50*time.Second))
	join(m, 1, epoch.Add(50*time.Second))
	if stateOf(m, epoch).WaitingDeadline != epoch.Add(70*time.Second).UnixMilli() {
		t.Fatal("new waiting period missing")
	}
}

func TestConcurrentRegistration(t *testing.T) {
	m := New()
	var wg sync.WaitGroup
	for i := range 24 {
		wg.Add(1)
		go func() {
			defer wg.Done()
			command(m, &testPeer{}, "session.join", map[string]string{"nickname": fmt.Sprintf("Player%d", i), "skinId": "red"}, epoch)
		}()
	}
	wg.Wait()
	if stateOf(m, epoch).PlayerCount != 1 {
		t.Fatal("duplicate reservation under concurrency")
	}
	m = New()
	for i := range 6 {
		wg.Add(1)
		go func() { defer wg.Done(); join(m, i, epoch) }()
	}
	wg.Wait()
	if stateOf(m, epoch).PlayerCount != 4 {
		t.Fatal("capacity exceeded under concurrency")
	}
}

func TestMalformedPayloadAndUnregisteredActions(t *testing.T) {
	m := New()
	p := &testPeer{}
	m.Handle(p, "session.join", json.RawMessage(`{"nickname":42}`), epoch)
	checkCode(t, p, "server.error", "invalid_payload")
	for _, event := range []string{"chat.send", "profile.update", "lobby.map_select", "session.leave"} {
		command(m, p, event, map[string]any{}, epoch)
		checkCode(t, p, "server.error", "not_registered")
	}
	command(m, p, "lobby.watch", map[string]any{}, epoch)
	if strings.Contains(string(p.last(t, "lobby.state")), "token") {
		t.Fatal("private field in public state")
	}
}

func TestGracePeriod(t *testing.T) {
	if session.GracePeriod != 30*time.Second {
		t.Fatal("wrong reconnect policy")
	}
}

func TestDisconnectedSlotsKeepCapacityUntilExpiry(t *testing.T) {
	m := New()
	peers := []*testPeer{}
	for i := range 4 {
		peers = append(peers, join(m, i, epoch))
	}
	for _, peer := range peers {
		m.Disconnect(peer, epoch.Add(time.Second))
	}
	newcomer := join(m, 4, epoch.Add(30*time.Second))
	checkCode(t, newcomer, "session.rejected", "lobby_full")
	if state := stateOf(m, epoch); state.ConnectedCount != 0 || state.PlayerCount != 4 || state.Status != "waiting" {
		t.Fatalf("lost reserved slots %+v", state)
	}
	m.Tick(epoch.Add(31 * time.Second))
	command(m, newcomer, "session.join", map[string]string{"nickname": "Newcomer", "skinId": "red"}, epoch.Add(31*time.Second))
	newcomer.last(t, "session.accepted")
	if state := stateOf(m, epoch); state.PlayerCount != 1 || state.WaitingDeadline != 0 {
		t.Fatalf("expiry did not reset lobby %+v", state)
	}
}

func TestUnicodeNicknameLengthAndTrim(t *testing.T) {
	m := New()
	p := &testPeer{}
	command(m, p, "session.join", map[string]string{"nickname": "  " + strings.Repeat("界", 16) + "  ", "skinId": "red"}, epoch)
	p.last(t, "session.accepted")
	if stateOf(m, epoch).Players[0].Nickname != strings.Repeat("界", 16) {
		t.Fatal("nickname not trimmed or Unicode length rejected")
	}
}

func TestUnlockableSkinsFollowSkinRules(t *testing.T) {
	for _, skin := range []string{"lin", "reboot", "jack"} {
		m := New()
		owner := &testPeer{}
		command(m, owner, "session.join", map[string]string{"nickname": "Owner", "skinId": skin}, epoch)
		if state := stateOf(m, epoch); len(state.Players) != 1 || state.Players[0].SkinID != skin {
			t.Fatalf("%s skin not accepted: %+v", skin, state.Players)
		}
		// Like every skin, only one player in the lobby may wear it.
		other := &testPeer{}
		command(m, other, "session.join", map[string]string{"nickname": "Copycat", "skinId": skin}, epoch)
		checkCode(t, other, "session.rejected", "skin_taken")
	}
}

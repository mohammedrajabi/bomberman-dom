package lobby

import (
	"encoding/json"
	"math"
	"reflect"
	"sync"
	"testing"
	"time"

	"bomberman-dom/backend/internal/game"
)

func activeLobby(t *testing.T) (*Manager, []*testPeer, time.Time) {
	t.Helper()
	m := New()
	peers := make([]*testPeer, 4)
	for i := range peers {
		peers[i] = join(m, i, epoch)
	}
	started := epoch.Add(10 * time.Second)
	m.Tick(started)
	return m, peers, started
}

func TestGameStartSnapshotAndAuthenticatedInput(t *testing.T) {
	m, peers, started := activeLobby(t)
	var initial game.Started
	_ = json.Unmarshal(peers[0].last(t, "game.started"), &initial)
	if initial.Arena.Columns != 15 || initial.Arena.Rows != 13 || len(initial.Players) != 4 {
		t.Fatal("missing initial arena/positions")
	}
	for _, p := range peers[1:] {
		var other game.Started
		_ = json.Unmarshal(p.last(t, "game.started"), &other)
		if !reflect.DeepEqual(initial, other) {
			t.Fatal("clients received different map/spawns")
		}
	}
	outsider := &testPeer{}
	command(m, outsider, "game.input", map[string]any{"sequence": 1, "direction": "right", "moving": true}, started)
	checkCode(t, outsider, "server.error", "not_registered")
	// Impersonation and client coordinates are ignored: peer 0 controls only player 0.
	command(m, peers[0], "game.input", map[string]any{"sequence": 1, "direction": "right", "moving": true, "playerId": initial.Players[1].ID, "x": 999, "y": 999}, started)
	m.Tick(started.Add(game.Step))
	var snapshot game.Snapshot
	_ = json.Unmarshal(peers[0].last(t, "game.snapshot"), &snapshot)
	if math.Abs(snapshot.Players[0].X-1.65) > 1e-6 || snapshot.Players[1].X != initial.Players[1].X {
		t.Fatal("input authority broken")
	}
	for _, p := range peers[1:] {
		var other game.Snapshot
		_ = json.Unmarshal(p.last(t, "game.snapshot"), &other)
		if !reflect.DeepEqual(snapshot, other) {
			t.Fatal("snapshots differ across clients")
		}
	}
	if snapshot.Tick != 1 || snapshot.ServerTime != started.Add(game.Step).UnixMilli() {
		t.Fatal("snapshot timing invalid")
	}
}

func TestInputReceiptAndSimulationAcknowledgementsStayDistinct(t *testing.T) {
	m, peers, started := activeLobby(t)
	command(m, peers[0], "game.input", map[string]any{"sequence": 1, "direction": "right", "moving": true, "speed": 999, "dt": 999}, started.Add(10*time.Millisecond))
	// A combat command forces a full snapshot before the next movement tick.
	command(m, peers[0], "game.bomb", map[string]any{}, started.Add(15*time.Millisecond))
	var state game.Snapshot
	if err := json.Unmarshal(peers[0].last(t, "game.snapshot"), &state); err != nil {
		t.Fatal(err)
	}
	p := state.Players[0]
	if p.Sequence != 1 || p.ProcessedSequence != 0 || p.X != 1.5 || p.Speed != game.Speed {
		t.Fatalf("receipt was simulated or client speed trusted: %+v", p)
	}
	if len(state.Bombs) != 1 || len(state.Bombs[0].Passage) != 1 {
		t.Fatal("prediction passage state missing")
	}
	m.Tick(started.Add(game.Step))
	if err := json.Unmarshal(peers[0].last(t, "game.snapshot"), &state); err != nil {
		t.Fatal(err)
	}
	p = state.Players[0]
	if p.ProcessedSequence != 1 || math.Abs(p.X-1.62) > 1e-7 || p.InputReceivedAt != started.Add(10*time.Millisecond).UnixMilli() {
		t.Fatalf("bad processed acknowledgement: %+v", p)
	}
}

func TestGameInputPayloadValidation(t *testing.T) {
	m := New()
	p := join(m, 0, epoch)
	command(m, p, "game.input", map[string]any{"sequence": 1, "direction": "right", "moving": true}, epoch)
	checkCode(t, p, "server.error", "not_in_match")
	m, peers, started := activeLobby(t)
	p = peers[0]
	for _, raw := range []string{`{}`, `{"sequence":1,"direction":"up"}`, `{"sequence":1.5,"direction":"up","moving":true}`, `{"sequence":-1,"direction":"up","moving":true}`, `{"sequence":1,"direction":"up","moving":"true"}`} {
		m.Handle(p, "game.input", json.RawMessage(raw), started)
		checkCode(t, p, "server.error", "invalid_input")
	}
	command(m, p, "game.input", map[string]any{"sequence": 1, "direction": "diagonal", "moving": true}, started)
	checkCode(t, p, "server.error", "invalid_direction")
	command(m, p, "game.input", map[string]any{"sequence": 2, "direction": "right", "moving": true}, started)
	command(m, p, "game.input", map[string]any{"sequence": 1, "direction": "left", "moving": true}, started)
	m.Tick(started.Add(game.Step))
	var snapshot game.Snapshot
	_ = json.Unmarshal(p.last(t, "game.snapshot"), &snapshot)
	if snapshot.Players[0].Sequence != 2 || snapshot.Players[0].Direction != "right" {
		t.Fatal("stale input applied")
	}
}

func TestGameDisconnectResumeAndExpiration(t *testing.T) {
	m, peers, started := activeLobby(t)
	a := peers[0]
	var credentials map[string]string
	_ = json.Unmarshal(a.last(t, "session.accepted"), &credentials)
	command(m, a, "game.input", map[string]any{"sequence": 5, "direction": "right", "moving": true}, started)
	m.Tick(started.Add(game.Step))
	x := m.game.Snapshot().Players[0].X
	initialMap := m.game.Started().Arena
	m.Disconnect(a, started.Add(game.Step))
	m.Tick(started.Add(2 * game.Step))
	if p := m.game.Snapshot().Players[0]; p.X != x || p.Moving || p.Connected {
		t.Fatal("disconnect did not stop movement")
	}
	replacement := &testPeer{}
	command(m, replacement, "session.resume", credentials, started.Add(3*game.Step))
	var restored game.Started
	_ = json.Unmarshal(replacement.last(t, "game.started"), &restored)
	if !reflect.DeepEqual(initialMap, restored.Arena) || restored.Players[0].X != x || restored.Players[0].Sequence != 0 || !restored.Players[0].Connected {
		t.Fatal("resume lost map, position, or input session")
	}
	m.Disconnect(a, started.Add(4*game.Step))
	if !m.game.Snapshot().Players[0].Connected {
		t.Fatal("old socket disconnected new session")
	}
	command(m, replacement, "game.input", map[string]any{"sequence": 1, "direction": "right", "moving": true}, started.Add(4*game.Step))
	m.Tick(started.Add(5 * game.Step))
	if m.game.Snapshot().Players[0].X <= x {
		t.Fatal("fresh connection sequence rejected")
	}
	m.Disconnect(replacement, started.Add(time.Second))
	m.Tick(started.Add(31 * time.Second))
	if p := m.game.Snapshot().Players[0]; !p.PermanentlyDisconnected || p.Connected || p.Moving {
		t.Fatal("expired match member not marked permanently disconnected")
	}
	command(m, &testPeer{}, "session.resume", credentials, started.Add(32*time.Second))
	if m.game.ID != restored.ID || len(m.game.Snapshot().Players) != 4 {
		t.Fatal("expiration replaced active match or removed its roster")
	}
}

func TestConcurrentInputsAndTicks(t *testing.T) {
	m, peers, started := activeLobby(t)
	var wg sync.WaitGroup
	for _, p := range peers {
		wg.Add(1)
		go func() {
			defer wg.Done()
			for seq := 1; seq <= 30; seq++ {
				command(m, p, "game.input", map[string]any{"sequence": seq, "direction": "right", "moving": true}, started.Add(time.Duration(seq)*game.Step))
			}
		}()
	}
	wg.Add(1)
	go func() {
		defer wg.Done()
		for i := 1; i <= 30; i++ {
			m.Tick(started.Add(time.Duration(i) * game.Step))
		}
	}()
	wg.Wait()
	if m.game.Snapshot().Tick != 30 {
		t.Fatal("simulation depended on input count")
	}
}

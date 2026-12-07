package game

import (
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"sync"
	"testing"
	"time"

	"github.com/gorilla/websocket"
)

// This deterministic server exists only in the opt-in test binary. It drives
// the real engine and frontend through WebSockets without adding debug routes
// or ability grants to the production server.
type advancedFixture struct {
	mu             sync.Mutex
	game           *Game
	peers          map[*websocket.Conn]string
	next, revision int
	workers        sync.WaitGroup
}

func (f *advancedFixture) send(c *websocket.Conn, kind string, payload any) {
	c.SetWriteDeadline(time.Now().Add(3 * time.Second))
	if err := c.WriteJSON(struct {
		Type    string `json:"type"`
		Payload any    `json:"payload"`
	}{kind, payload}); err != nil {
		c.Close()
	}
}
func (f *advancedFixture) state(c *websocket.Conn) {
	players := []Identity{}
	for _, p := range f.game.players {
		if !p.AI {
			players = append(players, p.Identity)
		}
	}
	f.send(c, "lobby.state", map[string]any{
		"players": players, "mode": f.game.mode, "playerCount": len(players), "connectedCount": len(players), "leaderId": "0", "mapId": "starlight",
		"status": "started", "serverTime": time.Now().UnixMilli(), "match": map[string]string{"id": f.game.ID},
	})
	f.send(c, "game.started", f.game.Started())
}
func (f *advancedFixture) phase(name string) {
	f.revision++
	now := time.Now()
	cfg := DefaultConfig()
	cfg.Powerups.DropChance = 1
	cfg.Powerups.Weights = []DropWeight{{"bomb-push", 1}}
	if name == "detonate" {
		cfg.Capacity = 2
	}
	if name == "push" {
		// The pushed bomb must outlast the push, disconnect and resume checks.
		cfg.Fuse = 15 * time.Second
	}
	g := NewWithConfig(fmt.Sprintf("advanced-%d", f.revision), "starlight", roster(4), now, 4, cfg)
	for i, p := range g.players {
		p.SkinID = []string{"red", "blue", "green", "yellow"}[i]
	}
	for y := 1; y < Rows-1; y++ {
		for x := 1; x < Columns-1; x++ {
			g.Arena.Tiles[y*Columns+x] = Empty
		}
	}
	g.players[0].X, g.players[0].Y = 3.5, 3.5
	g.players[1].X, g.players[1].Y = 9.5, 9.5
	item := func(i int, kind string) {
		p := g.players[i]
		g.items = append(g.items, Powerup{ID: g.entityID("item"), Type: kind, Cell: Cell{int(p.X), int(p.Y)}})
	}
	switch name {
	case "push":
		g.players[1].X, g.players[1].Y = 4.5, 3.5
		item(0, "bomb-push")
		item(1, "detonator")
		g.players[2].Eliminated, g.players[2].Lives = true, 0
	case "bomb-pass":
		item(0, "bomb-pass")
		g.players[1].X, g.players[1].Y = 4.5, 3.5
		g.PlaceBomb("1", now)
		g.players[1].X, g.players[1].Y = 9.5, 9.5
	case "block-pass":
		item(0, "block-pass")
		g.Arena.Tiles[3*Columns+4] = Block
		g.Arena.Tiles[3*Columns+6] = Wall
	case "detonate":
		item(0, "detonator")
	case "life":
		item(0, "extra-life")
	case "speed":
		item(0, "speed")
		g.Arena.Tiles[2*Columns+2] = Wall
	case "drop":
		g.players[0].X, g.players[0].Y = 1.5, 1.5
		g.Arena.Tiles[Columns+2] = Block
	}
	if name == "ai-duel" || name == "ai-retaliation" {
		g = aiFixture(2, "hard")
		g.ID = fmt.Sprintf("fixture-%d", f.revision)
		g.started = now
		g.lastStep = now
		g.clock = newClock(now, g.Config)
		p, q, bot := g.players[0], g.players[1], g.brain.player
		p.SkinID, q.SkinID = "red", "blue"
		p.X, p.Y = 3.5, 3.5
		q.X, q.Y = 4.5, 3.5
		bot.X, bot.Y = 5.5, 3.5
		if name == "ai-duel" {
			// Trapped at the end of the corridor. The adjacent teammate must survive.
			for x := 3; x <= 6; x++ {
				g.Arena.Tiles[2*Columns+x] = Wall
				g.Arena.Tiles[4*Columns+x] = Wall
			}
			g.Arena.Tiles[3*Columns+6] = Wall
			bot.Lives = 1
			// A block beyond the human makes it impossible to escape the blast through the owner.
			g.Arena.Tiles[3*Columns+2] = Wall
		} else {
			p.Lives, q.Lives = 1, 1
			g.items = []Powerup{{ID: "remote", Type: "detonator", Cell: tileOf(bot)}}
			g.brain.nextThink = now.Add(3 * Step)
		}
	}
	f.game = g
	for c := range f.peers {
		f.state(c)
	}
}
func (f *advancedFixture) socket(w http.ResponseWriter, r *http.Request) {
	c, err := (&websocket.Upgrader{}).Upgrade(w, r, nil)
	if err != nil {
		return
	}
	f.workers.Add(1)
	defer f.workers.Done()
	defer func() {
		c.Close()
		f.mu.Lock()
		defer f.mu.Unlock()
		if id, ok := f.peers[c]; ok {
			delete(f.peers, c)
			f.game.SetConnection(id, false, false)
		}
	}()
	c.SetReadLimit(4096)
	for {
		var incoming struct {
			Type    string
			Payload json.RawMessage
		}
		if err := c.ReadJSON(&incoming); err != nil {
			return
		}
		f.mu.Lock()
		var command struct {
			Token        string
			MatchID      string
			Sequence     uint64
			Direction    string
			Moving       bool
			Lives        *int
			LifeSequence *uint64
		}
		if err := json.Unmarshal(incoming.Payload, &command); err != nil {
			f.mu.Unlock()
			continue
		}
		id, known := f.peers[c]
		if incoming.Type == "lobby.watch" && !known {
			id = fmt.Sprint(f.next)
			f.next++
			known = true
			f.peers[c] = id
			f.game.SetConnection(id, true, false)
			f.send(c, "session.accepted", map[string]string{"playerId": id, "token": "fixture-" + id})
			f.send(c, "chat.history", map[string]any{"messages": []any{}})
			f.state(c)
		} else if incoming.Type == "session.resume" {
			for _, p := range f.game.players {
				if command.Token == "fixture-"+p.ID {
					id = p.ID
					known = true
					break
				}
			}
			if known {
				for old, oldID := range f.peers {
					if old != c && oldID == id {
						delete(f.peers, old)
						old.Close()
					}
				}
				f.peers[c] = id
				f.game.SetConnection(id, true, false)
				f.send(c, "session.accepted", map[string]string{"playerId": id, "token": "fixture-" + id})
				f.state(c)
			}
		} else if incoming.Type == "client.ping" {
			f.send(c, "server.pong", map[string]any{})
		} else if known && (command.MatchID == "" || command.MatchID == f.game.ID) && f.game.CurrentLife(id, command.Lives, command.LifeSequence) {
			code, message := "", ""
			switch incoming.Type {
			case "game.input":
				code, message = f.game.Input(id, Input{command.Sequence, command.Direction, command.Moving}, time.Now())
			case "game.bomb":
				code, message = f.game.PlaceBomb(id, time.Now())
			case "game.detonate":
				code, message = f.game.Detonate(id, time.Now())
			}
			if code != "" {
				f.send(c, "server.error", map[string]string{"code": code, "message": message})
			}
		}
		f.mu.Unlock()
	}
}
func TestAdvancedMultiplayerBrowser(t *testing.T) {
	if os.Getenv("ARENA_ADVANCED_BROWSER_TEST") != "1" {
		t.Skip("set ARENA_ADVANCED_BROWSER_TEST=1 for advanced Chrome verification")
	}
	runEngineBrowser(t, "advanced", "reset")
}

func TestAICombatBrowser(t *testing.T) {
	if os.Getenv("ARENA_AI_BROWSER_TEST") != "1" {
		t.Skip("set ARENA_AI_BROWSER_TEST=1")
	}
	runEngineBrowser(t, "ai-combat", "ai-duel")
}
func runEngineBrowser(t *testing.T, script, initial string) {
	f := &advancedFixture{peers: make(map[*websocket.Conn]string)}
	f.phase(initial)
	mux := http.NewServeMux()
	mux.HandleFunc("/ws", f.socket)
	mux.HandleFunc("/qa/phase", func(w http.ResponseWriter, r *http.Request) {
		var name string
		if err := json.NewDecoder(r.Body).Decode(&name); err != nil {
			http.Error(w, "phase", 400)
			return
		}
		switch name {
		case "ai-duel", "ai-retaliation", "push", "bomb-pass", "block-pass", "detonate", "life", "speed", "drop", "reset":
		default:
			http.Error(w, "unknown phase", 400)
			return
		}
		f.mu.Lock()
		f.phase(name)
		f.mu.Unlock()
		io.WriteString(w, "ok")
	})
	mux.Handle("/", http.FileServer(http.Dir("../../../frontend")))
	server := httptest.NewServer(mux)
	stop := make(chan struct{})
	f.workers.Add(1)
	go func() {
		defer f.workers.Done()
		timer := time.NewTicker(Step)
		defer timer.Stop()
		for {
			select {
			case now := <-timer.C:
				f.mu.Lock()
				f.game.Advance(now)
				events := f.game.TakeEvents()
				snapshot := f.game.Snapshot()
				for c := range f.peers {
					for _, event := range events {
						f.send(c, "game.event", event)
					}
					f.send(c, "game.snapshot", snapshot)
					if snapshot.Result != nil && len(events) > 0 {
						f.send(c, "game.ended", snapshot.Result)
					}
				}
				f.mu.Unlock()
			case <-stop:
				return
			}
		}
	}()
	defer func() {
		close(stop)
		f.mu.Lock()
		for c := range f.peers {
			c.Close()
		}
		f.mu.Unlock()
		server.Close()
		f.workers.Wait()
	}()
	cmd := exec.Command("node", "../../../tests/browser/"+script+".mjs", server.URL)
	cmd.Stdout, cmd.Stderr = os.Stdout, os.Stderr
	if err := cmd.Run(); err != nil {
		t.Fatal(err)
	}
}

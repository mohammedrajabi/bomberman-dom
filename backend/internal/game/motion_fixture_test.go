package game

import (
	"encoding/json"
	"os"
	"testing"
	"time"
)

func TestSharedMovementFixtures(t *testing.T) {
	data, err := os.ReadFile("../../../tests/fixtures/movement.json")
	if err != nil {
		t.Fatal(err)
	}
	var fixtures []struct {
		Name                string
		X, Y, Speed         float64
		Travel              string
		BombPass, BlockPass bool
		Solids              [][2]int
		Bomb                *Bomb
		Steps               [][2]json.RawMessage
		Want                [2]float64
	}
	if err := json.Unmarshal(data, &fixtures); err != nil {
		t.Fatal(err)
	}
	for _, f := range fixtures {
		t.Run(f.Name, func(t *testing.T) {
			g := openGame()
			p := g.players[0]
			p.X, p.Y, p.Speed, p.TravelDirection = f.X, f.Y, f.Speed, f.Travel
			p.BombPass, p.BlockPass = f.BombPass, f.BlockPass
			for _, c := range f.Solids {
				g.Arena.Tiles[c[1]*Columns+c[0]] = Block
			}
			if f.Bomb != nil {
				g.bombs = []*Bomb{f.Bomb}
			}
			for _, step := range f.Steps {
				var direction string
				var milliseconds float64
				json.Unmarshal(step[0], &direction)
				json.Unmarshal(step[1], &milliseconds)
				p.InputDirection, p.Held = direction, true
				g.moveInterval(p, time.Duration(milliseconds*float64(time.Millisecond)))
			}
			near(t, p.X, f.Want[0])
			near(t, p.Y, f.Want[1])
		})
	}
}

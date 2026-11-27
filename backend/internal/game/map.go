package game

import "math/rand"

const Columns, Rows = 15, 13

type Tile string

const (
	Empty Tile = "empty"
	Wall  Tile = "wall"
	Block Tile = "block"
)

// Arena is row-major: Tiles[y*Columns+x]. All themes use the same rules.
type Arena struct {
	Columns int    `json:"columns"`
	Rows    int    `json:"rows"`
	Tiles   []Tile `json:"tiles"`
}

type Point struct{ X, Y float64 }

var Spawns = [4]Point{{1.5, 1.5}, {13.5, 11.5}, {13.5, 1.5}, {1.5, 11.5}}

func Generate(seed int64) Arena {
	rng := rand.New(rand.NewSource(seed))
	a := Arena{Columns: Columns, Rows: Rows, Tiles: make([]Tile, Columns*Rows)}
	for y := range Rows {
		for x := range Columns {
			tile := Empty
			switch {
			case x == 0 || y == 0 || x == Columns-1 || y == Rows-1 || (x%2 == 0 && y%2 == 0):
				tile = Wall
			case !safeSpawn(x, y) && rng.Float64() < .5:
				tile = Block
			}
			a.Tiles[y*Columns+x] = tile
		}
	}
	return a
}

// Each corner has its spawn plus two open tiles in both escape directions.
func safeSpawn(x, y int) bool {
	dx, dy := min(x, Columns-1-x), min(y, Rows-1-y)
	return (dx == 1 && dy >= 1 && dy <= 3) || (dy == 1 && dx >= 1 && dx <= 3)
}

func (a Arena) Solid(x, y int) bool {
	return x < 0 || y < 0 || x >= a.Columns || y >= a.Rows || a.Tiles[y*a.Columns+x] != Empty
}

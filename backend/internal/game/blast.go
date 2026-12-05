package game

// Wire order for Bomb.Reach, including the final struck block or bomb.
var blastDirections = [...]Cell{{0, -1}, {0, 1}, {-1, 0}, {1, 0}}

func (g *Game) bombAt(cell Cell) *Bomb {
	for _, b := range g.bombs {
		if b.Cell == cell {
			return b
		}
	}
	return nil
}

// burning reports whether an unexpired flame covers cell.
func (g *Game) burning(cell Cell, now int64) bool {
	for _, f := range g.flames {
		if now >= f.ExpiresAt {
			continue
		}
		for _, tile := range f.Tiles {
			if tile == cell {
				return true
			}
		}
	}
	return false
}

func (g *Game) blastReach(b *Bomb) (reach [4]int) {
	for i, d := range blastDirections {
		for n := 1; n <= b.Range; n++ {
			c := Cell{b.X + n*d.X, b.Y + n*d.Y}
			if c.X < 0 || c.Y < 0 || c.X >= g.Arena.Columns || c.Y >= g.Arena.Rows {
				break
			}
			tile := g.Arena.Tiles[c.Y*g.Arena.Columns+c.X]
			if tile == Wall {
				break
			}
			reach[i] = n
			if tile == Block || g.bombAt(c) != nil {
				break
			}
		}
	}
	return
}

func (g *Game) refreshBlastReach() {
	for _, b := range g.bombs {
		b.Reach = g.blastReach(b)
	}
}

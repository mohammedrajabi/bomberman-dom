package game

import "math"

const HalfSize = .5 // A centered player fills one tile; epsilon permits touching faces.
const epsilon = 1e-8

func (a Arena) fits(x, y float64) bool {
	for row := int(math.Floor(y - HalfSize + epsilon)); row <= int(math.Floor(y+HalfSize-epsilon)); row++ {
		for col := int(math.Floor(x - HalfSize + epsilon)); col <= int(math.Floor(x+HalfSize-epsilon)); col++ {
			if a.Solid(col, row) {
				return false
			}
		}
	}
	return true
}

// sweep clamps the moving axis to the nearest obstacle face, without tunnelling.
func (a Arena) sweep(start, other, delta float64, horizontal bool) float64 {
	return sweep(start, other, delta, horizontal, a.Solid)
}

func sweep(start, other, delta float64, horizontal bool, solid func(int, int) bool) float64 {
	target := start + delta
	lo := int(math.Floor(min(start, target) - HalfSize + epsilon))
	hi := int(math.Floor(max(start, target) + HalfSize - epsilon))
	otherLo := int(math.Floor(other - HalfSize + epsilon))
	otherHi := int(math.Floor(other + HalfSize - epsilon))
	for cell := lo; cell <= hi; cell++ {
		for cross := otherLo; cross <= otherHi; cross++ {
			x, y := cell, cross
			if !horizontal {
				x, y = cross, cell
			}
			if !solid(x, y) {
				continue
			}
			// A non-owner already overlapping a newly placed bomb stays put;
			// collision resolution must never push/teleport them to another tile.
			if start+HalfSize > float64(cell)+epsilon && start-HalfSize < float64(cell+1)-epsilon {
				return start
			}
			if delta > 0 {
				target = min(target, float64(cell)-HalfSize)
			}
			if delta < 0 {
				target = max(target, float64(cell+1)+HalfSize)
			}
		}
	}
	return target
}

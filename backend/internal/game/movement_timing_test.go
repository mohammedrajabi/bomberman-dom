package game

import (
	"testing"
	"time"
)

func TestReceiptTimedTapAndProcessedAcknowledgement(t *testing.T) {
	g := openGame()
	p := g.players[0]
	g.Input("0", Input{1, "right", true}, epoch.Add(10*time.Millisecond))
	g.Input("0", Input{2, "right", false}, epoch.Add(20*time.Millisecond))
	before := g.Snapshot().Players[0]
	if before.Sequence != 2 || before.ProcessedSequence != 0 {
		t.Fatal("receipt acknowledged as simulated")
	}
	ticks(g, 1)
	near(t, p.X, 1.53)
	if p.ProcessedSequence != 2 || p.InputReceivedAt != epoch.Add(20*time.Millisecond).UnixMilli() || p.Held {
		t.Fatal("incorrect processed edge")
	}
	ticks(g, 2)
	near(t, p.X, 1.53)
}

func TestRapidInputsCannotMintMovementTime(t *testing.T) {
	for _, count := range []int{1, 20, 40} {
		g := openGame()
		for i := 1; i <= count; i++ {
			g.Input("0", Input{uint64(i), "right", true}, epoch.Add(25*time.Millisecond))
		}
		ticks(g, 1)
		near(t, g.players[0].X, 1.575)
	}
	g := openGame()
	g.Input("0", Input{1, "right", true}, epoch.Add(60*time.Millisecond))
	ticks(g, 1)
	near(t, g.players[0].X, 1.5)
	if g.players[0].ProcessedSequence != 0 {
		t.Fatal("future input applied retroactively")
	}
	ticks(g, 1)
	near(t, g.players[0].X, 1.62)
}

func TestTimedChangesSpeedAndConnectionReset(t *testing.T) {
	g := openGame()
	p := g.players[0]
	p.Speed = 6
	g.Input("0", Input{1, "right", true}, epoch)
	g.Input("0", Input{2, "left", true}, epoch.Add(30*time.Millisecond))
	g.Input("0", Input{3, "left", false}, epoch.Add(40*time.Millisecond))
	ticks(g, 1)
	near(t, p.X, 1.62)
	if g.Snapshot().Players[0].Speed != 6 {
		t.Fatal("effective speed missing")
	}
	g.Input("0", Input{4, "right", true}, g.lastStep.Add(time.Millisecond))
	g.SetConnection("0", false, false)
	g.SetConnection("0", true, false)
	ticks(g, 1)
	near(t, p.X, 1.62)
	if p.ProcessedSequence != 0 || p.Sequence != 0 || p.Held || len(p.pending) != 0 {
		t.Fatal("resume retained stale prediction state")
	}
}

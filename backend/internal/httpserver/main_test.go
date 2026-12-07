package httpserver

import (
	"os"
	"testing"

	"bomberman-dom/backend/internal/lobby"
)

// End-to-end protocol tests act as soon as a match starts; the opening
// count-in is covered by the lobby tests.
func TestMain(m *testing.M) {
	lobby.StartCountIn = 0
	os.Exit(m.Run())
}

package httpserver

import (
	"os"
	"os/exec"
	"testing"
)

func TestAIModeBrowser(t *testing.T) {
	if os.Getenv("ARENA_AI_BROWSER_TEST") != "1" {
		t.Skip("set ARENA_AI_BROWSER_TEST=1 to run Chrome modes")
	}
	for _, mode := range []string{"solo", "coop"} {
		t.Run(mode, func(t *testing.T) {
			server, _ := foundation(t)
			cmd := exec.Command("node", "../../../tests/browser/ai.mjs", server.URL, mode)
			cmd.Stdout, cmd.Stderr = os.Stdout, os.Stderr
			if err := cmd.Run(); err != nil {
				t.Fatal(err)
			}
		})
	}
}

# Solo and Co-Op vs AI (M6.4)

The shared lobby offers Free-for-All, Solo and Co-Op. The default is Free-for-All with Normal difficulty preselected. The leader can configure mode and difficulty until the match or a voted Free-for-All rematch locks the roster.

| Mode | Human roster | Start |
| --- | --- | --- |
| Free-for-All | 2–4 | Existing waiting, start countdown and rematch vote |
| Solo | Exactly 1 registered, connected human | Leader presses **Start Solo Match**, then 10 seconds |
| Co-Op | Exactly 2–3 registered humans, all connected | 3 starts the 10-second countdown immediately. With 2, the 20-second gathering period runs first. |

Changing modes restarts gathering. Difficulty changes preserve the deadline. Joins, disconnects and expiration revalidate the countdown under the lobby mutex. An incompatible roster stays together and gets a count explanation. Players can leave voluntarily or the leader can select another mode. Relay uses an arena spawn and a dedicated robot sprite. Only humans occupy lobby reservations, own sessions, exchange chat or receive WebSocket messages.

## Combat and results

The game engine appends one AI identity scoped to the match. Every participant starts with three lives, one bomb, range two and speed three. The AI can collect the same eight items, with the same caps, collision rules, respawns and explosion damage. All inputs and power-up effects are authoritative. Human reconnection restores the running game, including Relay and active bombs.

In Co-Op, another human's blast cannot damage a teammate. Self-damage and AI damage apply as usual. Each bomb retains its owner's damage rules in a chain reaction. After the complete tick's damage and forfeits, any surviving human wins for every human participant when the AI is eliminated. An AI survivor wins if all humans are eliminated. Simultaneous final eliminations draw. Results include both sides' statistics. In AI modes, **Return to Lobby** marks a human ready. Once every reserved human is ready, everyone returns together. **Exit** releases a session and disconnected sessions expire under the existing grace policy. Solo can return immediately. New matches create a fresh robot, brain, ID, map, lives and upgrades.

## Decisions and navigation

The existing 20 Hz simulation drives the brain. Each decision evaluates a bounded breadth-first search of the 15 by 13 grid and retains the next tile as a waypoint. Between decisions the AI issues ordinary movement changes and uses the same swept collision solver, speed and turn handling as humans. Reachable positions are scored using human distance, item availability and firing lanes to blocks or humans. The AI checks the geometry of a hypothetical bomb and searches for an escape before using the normal placement command.

The danger grid combines active flame expiry, existing bomb deadlines, immediate remote-trigger threats and earliest chain ignition. It calls the same blast-reach calculation as explosions. Search compares tile travel time and a difficulty margin against danger intervals. Pass abilities affect traversability. Bomb Push uses ordinary movement physics. With a Detonator, the AI previews triggering its oldest bomb and fires when its current body is clear of the immediate chain. The normal maximum fuse still applies.

| Difficulty | Decision interval | Minimum time between successful placements | Escape margin | Pickup score bonus |
| --- | ---: | ---: | ---: | ---: |
| Easy | 450 ms | 4 s | 80 ms | 6 |
| Normal | 250 ms | 2 s | 150 ms | 14 |
| Hard | 150 ms | 1.2 s | 220 ms | 22 |

These parameters live in `backend/internal/game/ai.go`. A waypoint can survive multiple decisions. Changes near the current route trigger reconsideration on the next decision. Planning is deterministic for a given world and ordered inputs. There is no per-bot clock or goroutine. The snapshot broadcaster and browser interpolation handle AI movement like other remote movement.

## Protocol and files

- `lobby.mode_select` accepts `{"mode":"coop","difficulty":"hard"}`. Valid modes are `ffa`, `solo` and `coop`. Only the registered leader can configure the lobby. `lobby.start_solo` accepts an empty object and validates the mode and roster.
- `lobby.state` publishes mode, difficulty, human counts and authoritative deadlines. Its human roster continues to drive registration and skin reservations. The match roster includes the AI.
- `game.started` and `game.snapshot` include mode, AI difficulty and player fields `ai` and `team` for AI matches. Teams are `humans` and `ai`. Existing snapshots carry positions, health, abilities and active entities. Client input handlers bind every command to the human socket's session.
- `game.ended` includes mode, difficulty, standings and `winningSide` (`humans`, `ai` or `draw`). The AI modes use `game.return_to_lobby` with the completed match ID.
- Lobby authorization and lifecycle live in `backend/internal/lobby/{mode,lobby}.go`. Simulation and navigation live in `backend/internal/game/{ai,ai_path}.go`, with integration in game state, damage and results. The lobby, HUD character asset and results use the existing DOM framework. The original robot artwork is `frontend/assets/sprites/relay.svg`.

## Verification and performance

Engine tests exercise obstacle avoidance, escape and bombing on each difficulty, timed chain danger, maximum movement speed, upgrades, remote detonation, pass abilities, self-damage, friendly fire and all three outcomes. Lobby tests cover leader authorization, invalid configurations, human counts from one through four, interrupted countdowns and session restoration. Browser tests use the production handler for Solo and three-human Co-Op. A separate test-only WebSocket fixture runs two humans against the real AI in deterministic combat scenarios. The production runs also start consecutive matches and verify new match IDs, initial lives, empty bomb lists and reset statistics. The deterministic fixture verifies friendly fire, self-damage, human victory, AI victory, pickup, manual detonation and escape across clients. The simultaneous draw is covered in Go.

On this Windows host, rerunning the pre-change M6.1 four-client browser workload produced 59.7 FPS and 16.9 ms p95. The previously documented run produced 49.5 FPS and 33.4 ms p95. The original slowdown did not reliably reproduce. The initial production Solo sample measured 56.1 FPS with 18.1 ms p95. Three-human Co-Op measured 42.9 FPS with 34.4 ms p95. Each AI-mode sample measured a foreground Chrome client for 8.2 seconds. Fixture and production workloads differ. The final Hard simulation-plus-snapshot microbenchmark averaged 1.90 microseconds per Solo tick and 2.00 microseconds per three-human Co-Op tick, with four allocations per tick in both cases. It excludes JSON encoding, network delivery and rendering.

The full Go suite, race detector, vet, formatting and module tidy checks passed. All 61 JavaScript tests passed, as did syntax checks on 43 modules. The four-client production Free-for-All browser regression completed two rounds, including chat, reconnect, spectating, results and cleanup. The advanced power-up browser regression passed on rerun (56.8 FPS, 16.8 ms p95). One earlier advanced run timed out during its timed Bomb Pass crossing on a loaded machine. A subsequent run of both AI lobby modes also verified fresh state on the second match.

The final production browser run passed both modes, including a second match in each. The table shows the foreground client's measured presentation intervals on this host.

| Final Chrome workload | Average FPS | p95 frame time |
| --- | ---: | ---: |
| Solo | 59.4 | 16.8 ms |
| Co-Op with three local Chrome clients | 20.7 | 67.0 ms |
| Same Co-Op match with the other two pages temporarily frozen | 22.6 | 83.2 ms |

Suspending the two other pages preserved their sessions and the server simulation. It yielded little recovery in average FPS and worse p95 in this sequential sample. Co-Op missed the 60 FPS target. The small server step cost and variable legacy browser baseline leave the historical slowdown unresolved. CPU/GPU tracing on separate client devices would help distinguish foreground rendering, browser scheduling and contention on the test host.

To repeat from the repository root with Go, Node and Chrome:

~~~powershell
go mod tidy
go fmt ./...
go vet ./...
go test ./...
go test -race ./...
node --test tests/*.test.mjs
go test ./backend/internal/game -run '^$' -bench BenchmarkAIMatchStep -benchmem
$env:ARENA_AI_BROWSER_TEST='1'
go test ./backend/internal/httpserver -run TestAIModeBrowser -count=1 -v
go test ./backend/internal/game -run TestAICombatBrowser -count=1 -v
$env:ARENA_BROWSER_TEST='1'
go test ./backend/internal/httpserver -run TestDesktopMultiplayer -count=1 -v
$env:ARENA_ADVANCED_BROWSER_TEST='1'
go test ./backend/internal/game -run TestAdvancedMultiplayerBrowser -count=1 -v
~~~

The AI predicts placed bombs using current blockers. It can be surprised by later pushes, new bombs, destroyed blocks or remote triggers. Its merged danger intervals can rule out a safe gap between explosions, and it does not plan multi-push puzzles. Real WAN latency, other browsers, low-end devices and long sessions have not been profiled. The measurements do not establish consistent 60 FPS.

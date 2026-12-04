# Bomberman-DOM

**Solo and Co-Op vs AI** are available from the shared lobby. Choose **Enter arena**, register, and use the leader's **Game mode** and **AI difficulty** selectors. In Solo, click **Start Solo Match** with one registered player. In Co-Op, two or three connected humans face Relay together. Teammates are protected from each other's blasts, and a surviving teammate can secure victory for the whole team. Free-for-All is the default. See the [Solo and Co-Op guide](docs/m6-solo-coop-ai.md) for rules, protocol, measurements and verification.

**M6.1 adds Bomb Push, Bomb Pass, Block Pass, Detonator, and Extra Life.** See the [advanced power-up rules, protocol, tests, and measurements](docs/m6-advanced-powerups.md). The existing [M5 animation, audio, recovery, and performance work](docs/m5-polish-optimization.md) is preserved.

Destroying a block has a 30% chance to reveal one of eight weighted power-ups. Bomb Up, Flame Up and Speed Up keep their existing effects. The five advanced items grant bomb pushing, passage through bombs or blocks, manual detonation, or one extra life (maximum five). Abilities survive damage and reconnection and reset between matches. Each player's HUD shows lives, bomb capacity, flame range, speed and unlocked abilities. Go owns drops, pickups and stat changes. Read [M4 rules and protocol](docs/m4-powerups.md), [M3 combat](docs/m3-combat.md), [movement](docs/m2-gameplay.md) and [the lobby guide](docs/m1-lobby.md).

Default controls are **WASD / arrow keys** to move, **Space** to place a bomb, and **E** to detonate your oldest bomb after collecting Detonator. All bindings can be changed in Settings. Normal bombs retain their two-second fuse. Bombs placed with Detonator have a configurable 15-second maximum lifetime, or explode sooner through manual detonation or a chain reaction.

## Run locally

Movement now uses local prediction/reconciliation and an 80 ms remote interpolation buffer. See [movement architecture](docs/m2-gameplay.md).

Install Go 1.25 or newer. No Node.js, frontend packages, or build step are required. From the repository root:

```sh
go mod download
go run ./backend/cmd/server
```

Open [http://localhost:8080](http://localhost:8080). Select **Enter arena**. The connection bar shows **Connected** and the ping round trip. Choose a nickname and available skin, then select **Join lobby**. **Test connection** sends another ping. A lost session reconnects automatically for up to 30 seconds. **Reconnect** can retry immediately. **Settings** in the shared header opens controls, audio, and display preferences on every screen. FPS is enabled for new users and appears in the shared header on every screen. Saved choices are restored on refresh. Frontend edits take effect on reload; restart Go after backend edits. Press Ctrl+C to shut down.

Configuration:

| Environment variable | Default | Purpose |
| --- | --- | --- |
| `PORT` | `8080` | Shared HTTP and WebSocket port (1–65535) |
| `FRONTEND_DIR` | `frontend` | Static root, relative to working directory or absolute |

For example, in PowerShell:

```powershell
$env:PORT = '8081'
go run ./backend/cmd/server
```

Run from the repository root, or set `FRONTEND_DIR` to the frontend's absolute path. Open the page through Go rather than `file://` or another development server. The server listens on all interfaces. HTTPS termination can be added by a reverse proxy that preserves the Host header and supports WebSocket upgrades; the browser automatically selects `wss://` on HTTPS pages.

## Structure

```text
backend/
  cmd/server/main.go                 # Configuration, signals, graceful shutdown
  internal/httpserver/server.go      # net/http routing and static serving
  internal/httpserver/server_test.go # HTTP/WebSocket integration tests
  internal/ws/handler.go             # JSON protocol and connection lifecycle
  internal/lobby/{lobby.go,lobby_test.go} # Shared lobby, chat, authoritative timers
  internal/session/session.go       # Secure credentials and reconnect policy
  internal/game/                    # Arena, spawning, movement, collision, fixed simulation
    {game,map,player,movement,collision}.go
    game_test.go
    {bomb,explosion,damage,results}.go # Combat and immutable results
    {powerup,abilities}.go            # Weighted drops, abilities, pushes and detonation
    combat_test.go
    advanced_powerup_test.go         # Ability interactions and deterministic rules
    advanced_browser_test.go         # Opt-in four-client advanced-power-up fixture
frontend/
  index.html
  css/main.css
  assets/{sprites,maps}/            # Original SVG characters and theme illustrations
  framework/                        # Existing Mini-Framework, unchanged
  src/
    main.js                         # Application initialization and ping state
    net/websocket.js                # WebSocket transport, retry and session resumption
    screens/landing.js              # Main menu
    screens/multiplayer.js          # Registration and lobby
    screens/game.js                 # Static arena, actors, HUD, animation loop
    screens/results.js              # Winner/draw, standings, coordinated return
    game/{keyboard,interpolation}.js # Input changes and ordered snapshot interpolation
    game/combat.js                  # Stable bomb/flame entities and tile changes
    audio/audio.js                  # Original synthesized music and sound effects
    components/{characters,profile,chat,game-settings}.js
tests/browser/                      # Chrome DevTools traces and multiplayer verification
tests/browser/advanced.mjs           # Four-client advanced ability verification
tests/advanced.test.mjs              # Detonator keyboard and original icon checks
tests/polish.test.mjs               # Deterministic transport and audio tests
docs/m5-polish-optimization.md
docs/m6-advanced-powerups.md
docs/project-design.md
go.mod
go.sum
```

The entry point coordinates menu, registration, lobby, gameplay and results using the custom Mini-Framework. Game styling lives in `frontend/css/game.css` and `frontend/css/combat.css`.

## Architecture and protocol

Go's `net/http` serves `frontend/` at `/` and Gorilla WebSocket at `/ws` on the same listener. The frontend uses the current page's host and chooses `ws://` or `wss://`. Gorilla's default origin check rejects browser origins with a different host; clients without an Origin header are allowed for non-browser tooling.

Each connection has one read loop and one writer goroutine with a bounded outgoing queue. A mutex protects the active connection registry; a separate lobby mutex serializes shared state and ordered event enqueueing. Slow consumers are disconnected. Shutdown stops the lobby clock and upgrades, sends going-away control frames, closes active sockets, waits for their handlers, and drains HTTP requests. HTTP header and WebSocket write deadlines bound stalled operations. Incoming WebSocket messages are limited to 4 KiB. Control ping frames every 10 seconds and a 25-second pong deadline detect half-open sockets.

Messages use an extensible `{ "type": "...", "payload": {} }` envelope. M0 supports:

```json
{"type":"client.ping","payload":{}}
```

```json
{"type":"server.pong","payload":{}}
```

The browser measures the round-trip time locally. Invalid JSON, invalid envelopes, binary messages, and unsupported types receive `server.error` with a `code` and readable `message` in the payload. The connection stays usable after these errors. Oversized messages close that connection with code 1009. This application ping/pong is separate from WebSocket control frames, which Gorilla handles normally.

The frontend imports `element` and `state` through the Mini-Framework's public `index.js`. All screen elements, attributes, text, children, and button handlers use its builder API. Reactive status text uses `state()` and `bindText()`. The only DOM lookup selects the existing mount point. The framework's router remains available for later screens. No external frontend framework, Canvas, or WebGL is used.

## Verification

```sh
go mod tidy
go fmt ./...
go vet ./...
go test ./...
go test -race ./...
node --test tests/*.test.mjs
```

Integration tests use the actual frontend files and a real local HTTP/WebSocket server to cover static assets, same-origin ping/pong, validation and recovery, cross-origin rejection, simultaneous clients, oversized messages, shutdown, registration, public/private event separation, leader map selection, chat, session takeover, and leaving. Lobby unit tests use explicit timestamps to verify exact waiting, countdown, and expiration boundaries without sleeps. JavaScript syntax can be checked with `node --check <file>`; Node is only needed for this optional development check.

## Test with 2–4 tabs

1. Open fresh tabs at the same URL (rather than duplicating a registered tab, which can copy its sessionStorage). Register unique nicknames and skins. Ordinary tabs and private windows share the server lobby; sessions are tab-local.
2. Check the occupied skins, player count, your profile highlight, and the leader crown. Edit your nickname/skin using **Change nickname or skin**. Only the leader's theme buttons are enabled.
3. Send chat with Enter or **Send**. Try an empty message. Nicknames and messages containing markup display as plain text.
4. With two or three connected players, wait for the first player's 20-second waiting period to finish. Four connected players trigger the 10-second countdown immediately. All players enter the same arena. Hold WASD/arrows to move; press Space to place a bomb. Starting bombs have a 2-second fuse, range 2, and capacity 1. Escape the blast, destroy blocks, and watch lives across tabs. Collect advanced items and check the compact ability icons. With Detonator, press E to trigger your oldest bomb, or wait for its 15-second safety deadline.
5. During a countdown, leave or navigate away until only one player remains connected; the countdown cancels. Disconnected slots remain reserved for 30 seconds. An unexpected disconnect automatically resumes the same identity during that period. After expiration, the skin/slot is released and leadership transfers if needed.
6. Players start with three lives and receive 1.25 seconds of invincibility after damage. Zero lives turns a player into a spectator with chat. One remaining active player wins; simultaneous final elimination is a draw. Results offer **Play Again** and **Exit**, with a 20-second server-owned vote deadline. Two or more connected voters enter the existing 10-second start countdown. Unanimous voting starts that process immediately. With fewer than two votes, everyone returns to nickname and skin selection. Participating voters retain their names, skins and sessions. Combat state resets for the next round. Exit releases the session and remembers the profile on this browser. See [rematch rules and protocol](docs/rematches.md).
7. **Leave lobby** releases a slot immediately; closing a tab uses the grace period. **Leave match** permanently forfeits your combat slot. New registration waits until results are resolved or all members permanently leave. Refresh during a match/results to verify state restoration.

All state is in memory and is cleared when Go restarts. Dropped connections and refreshes resume using the private sessionStorage credential and restore current combat or results. Upgrades survive damage and reconnection and reset for the next match. Detailed timing, collision, return policy, event schemas, and test coverage are in [M3 combat](docs/m3-combat.md).

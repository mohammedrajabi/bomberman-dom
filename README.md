# Bomberman-DOM

A multiplayer browser game built with the existing custom JavaScript Mini-Framework and Go. **M3 — Bomb Combat** supports complete matches: bombs, chain reactions, block destruction, three lives, damage/invincibility, spectators, winners/draws, standings, and coordinated return to the lobby. M0–M2 registration, skins, chat, themes, matchmaking, movement, and 30-second resumption remain available. See [project design](docs/project-design.md), [M1 lobby](docs/m1-lobby.md), [M2 movement](docs/m2-gameplay.md), and [M3 combat/protocol](docs/m3-combat.md).

## Run locally

Movement now uses local prediction/reconciliation and an 80 ms remote interpolation buffer. See [movement architecture, file inventory, and validation](docs/movement-responsiveness.md).

Install Go 1.25 or newer. No Node.js, frontend packages, or build step are required. From the repository root:

```sh
go mod download
go run ./backend/cmd/server
```

Open [http://localhost:8080](http://localhost:8080). The page should show **Connected** and **Ping / pong verified** above registration. Choose a nickname and available skin, then select **Join lobby**. **Test connection** sends another ping; **Reconnect** opens a fresh connection and resumes your session. Frontend edits take effect on reload; restart Go after backend edits. Press Ctrl+C to shut down.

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
    combat_test.go
frontend/
  index.html
  css/main.css
  assets/{sprites,maps}/            # Original SVG characters and theme illustrations
  framework/                        # Existing Mini-Framework, unchanged
  src/
    main.js                         # Application initialization and ping state
    net/websocket.js                # Reusable JSON WebSocket client
    screens/landing.js              # Framework-rendered temporary screen
    screens/multiplayer.js          # Registration and lobby
    screens/game.js                 # Static arena, actors, HUD, animation loop
    screens/results.js              # Winner/draw, standings, coordinated return
    game/{keyboard,interpolation}.js # Input changes and ordered snapshot interpolation
    game/combat.js                  # Stable bomb/flame entities and tile changes
    components/{characters,profile,chat}.js
docs/project-design.md
go.mod
go.sum
```

The original `frontend/framework` and `frontend/src` layout is retained. The M0 landing module remains available, while the entry point initializes registration, lobby, gameplay, and results screens. The Mini-Framework is unchanged. Game styling is in `frontend/css/game.css` and `frontend/css/combat.css`; frontend unit tests are in `tests/frontend-game.test.mjs`.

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
node --test tests/frontend-game.test.mjs
```

Integration tests use the actual frontend files and a real local HTTP/WebSocket server to cover static assets, same-origin ping/pong, validation and recovery, cross-origin rejection, simultaneous clients, oversized messages, shutdown, registration, public/private event separation, leader map selection, chat, session takeover, and leaving. Lobby unit tests use explicit timestamps to verify exact waiting, countdown, and expiration boundaries without sleeps. JavaScript syntax can be checked with `node --check <file>`; Node is only needed for this optional development check.

## Test with 2–4 tabs

1. Open fresh tabs at the same URL (rather than duplicating a registered tab, which can copy its sessionStorage). Register unique nicknames and skins. Ordinary tabs and private windows share the server lobby; sessions are tab-local.
2. Check the occupied skins, player count, your profile highlight, and the leader crown. Edit your nickname/skin using **Change nickname or skin**. Only the leader's theme buttons are enabled.
3. Send chat with Enter or **Send**. Try an empty message. Nicknames and messages containing markup display as plain text.
4. With two or three connected players, wait for the first player's 20-second waiting period to finish. Four connected players trigger the 10-second countdown immediately. All players enter the same arena. Hold WASD/arrows to move; press Space to place a bomb. Bombs have a 2-second fuse, range 2, and capacity 1. Escape the blast, destroy blocks, and watch lives across tabs.
5. During a countdown, leave or navigate away until only one player remains connected; the countdown cancels. Disconnected slots remain reserved for 30 seconds. Refresh or **Reconnect** within that period to resume the same identity. After expiration, the skin/slot is released and leadership transfers if needed.
6. Players start with three lives and receive 1.25 seconds of invincibility after damage. Zero lives turns a player into a spectator with chat. One remaining active player wins; simultaneous final elimination is a draw. Results stay visible until everyone selects **Return to lobby** or an unready disconnected session expires. Names, skins, sessions, and leadership order persist; combat state resets for the next round.
7. **Leave lobby** releases a slot immediately; closing a tab uses the grace period. **Leave match** permanently forfeits your combat slot. New registration waits until results are resolved or all members permanently leave. Refresh during a match/results to verify state restoration.

All state is in memory and is cleared when Go restarts. Reconnect is manual after a dropped connection; refresh resumes automatically using sessionStorage and restores current combat/results. M3 has no power-ups, upgrades, AI, teams, ghost mode, or bomb pushing/passing. Detailed timing, collision, return policy, event schemas, and test coverage are in [M3 combat](docs/m3-combat.md).

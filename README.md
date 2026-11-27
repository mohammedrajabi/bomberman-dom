# Bomberman-DOM

A multiplayer browser game built with the existing custom JavaScript Mini-Framework and Go. **M0 — Project Foundation** provides a temporary arcade landing screen and a working HTTP/WebSocket connection. Gameplay and lobby features belong to later milestones; see [project design](docs/project-design.md).

## Run locally

Install Go 1.25 or newer. No Node.js, frontend packages, or build step are required. From the repository root:

```sh
go mod download
go run ./backend/cmd/server
```

Open [http://localhost:8080](http://localhost:8080). The page should show **Connected** and **Ping / pong verified**. **Test connection** sends another ping; **Reconnect** opens a fresh connection. Open multiple tabs to try independent connections. Frontend edits take effect on reload; restart Go after backend edits. Press Ctrl+C to shut down.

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
frontend/
  index.html
  css/main.css
  framework/                        # Existing Mini-Framework, unchanged
  src/
    main.js                         # Application initialization and ping state
    net/websocket.js                # Reusable JSON WebSocket client
    screens/landing.js              # Framework-rendered temporary screen
docs/project-design.md
go.mod
go.sum
```

The original `frontend/framework` and `frontend/src` layout is retained. The demo nickname/lobby flow was replaced with the M0 landing screen. Asset and game modules can be added when those milestones need them.

## Architecture and protocol

Go's `net/http` serves `frontend/` at `/` and Gorilla WebSocket at `/ws` on the same listener. The frontend uses the current page's host and chooses `ws://` or `wss://`. Gorilla's default origin check rejects browser origins with a different host; clients without an Origin header are allowed for non-browser tooling.

Each connection has one read loop and one owner of data writes. A mutex protects the active connection registry. Shutdown stops upgrades, sends going-away control frames, closes active sockets, waits for their handlers, and drains HTTP requests. HTTP header and WebSocket write deadlines bound stalled operations. Incoming WebSocket messages are limited to 4 KiB.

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
```

Integration tests use the actual frontend files and a real local HTTP/WebSocket server to cover static assets, same-origin ping/pong, validation and recovery, cross-origin rejection, simultaneous clients, oversized messages, and shutdown. To check interactively, load the app in multiple tabs, select **Test connection**, stop the server to observe disconnection, restart it, and select **Reconnect**.

M0 intentionally has no automatic session reconnection, registration, lobby, chat, maps, movement, or combat. Reconnect is manual; session resumption belongs to later milestones.

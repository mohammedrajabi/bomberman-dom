# M5 — Polish, performance and session recovery

M5 keeps the 50 ms Go simulation step, 3 tiles/second base speed, local prediction, reconciliation, and 80 ms remote interpolation buffer. The client uses the existing Mini-Framework and DOM. Balancing, map generation, damage, respawning, item drops and match outcomes still come from Go.

## Rendering and animation

The game screen owns a single recurring animation callback. Player position is a percentage translation of a one-tile actor, so resizing the arena scales movement without reading geometry. Separate cached values gate pose, facing, connection and position writes. A stationary remote player can reuse the authoritative pose object during interpolation.

The six-row original sprite atlas contains a neutral pose and two strides for each facing and skin. The movement loop advances a walking pose every 145 ms and offsets idle breathing among players. Buffered turns use actual travel direction while moving. The actor root carries position and the inner sprite carries costume, damage and elimination effects. A dashed outline also signals temporary protection. Reduced-motion mode retains directional stills and static protection cues.

Bombs pulse and change color toward their authoritative detonation time. The flame renderer uses the server's ordered blast cells to draw a center, arms and endpoints. One opacity envelope serves each entire explosion. Overlapping blasts keep their own IDs. Terrain becomes empty immediately when the destruction event arrives. Debris and pickup effects clean up on animation end or cancellation. The M4 sprites use distinct colored rims, and changes to lives or upgrades briefly pulse their HUD labels. The three themes and projected danger tiles continue to use the established rules.

## Measured bottlenecks

- Full state restoration previously assigned a class to every terrain tile and rebuilt all power-ups on the same map. The renderer now compares terrain types, retains stable item IDs and refreshes fuse and flame timing from the restored clock.
- Restoring 50 chat messages previously interleaved insertions and scroll geometry reads. History now inserts the batch and scrolls once after attachment. New live messages still respect a reader who scrolled up.
- A prototype continuous idle animation produced 996 paint records in one 8.2-second window, even though it averaged 60 FPS. The shipped renderer changes discrete sprite poses in the existing game loop. Flame animation also runs on each blast group to avoid a compositor layer for every animated tile.
- A stopped screen cancels its game frame and keyboard handlers. Returning to the lobby, leaving the match or reaching results releases the timeline, prediction history, combat maps, tile references, actor rows and HUD. App-wide handlers belong to the page. Page hide closes the transport and audio context and cancels ping and lobby timers. Back/forward-cache restoration reconnects using the saved session.

## Audio and controls

The **Sound** control is available on every screen. Master mute and separate music and effects sliders persist under `bomberman.audio.v1` in localStorage. Defaults are 28% music and 45% effects. Blocked storage falls back to in-memory settings.

A pointer or keyboard gesture unlocks native Web Audio. Original menu, lobby, match and results melodies are synthesized into reusable mono buffers. Browser audio time drives each loop. Selection, lobby join, the final three countdown ticks, placement, detonation, block destruction, collection, damage, elimination, victory and defeat have distinct cues. Duplicate effect types within 85 ms coalesce, with a maximum of five concurrent effects. Screen changes stop old voices and hidden documents go silent.

## Connection lifecycle

A dropped socket freezes the last confirmed player poses and disables input and prediction. One client attempts recovery after 0.5, 1, 2 and then at most 4 seconds between attempts. A stalled handshake is abandoned after 5 seconds. A session has one 30-second recovery deadline across attempts. The server still owns its reservation and expiration. An online event or returning to a visible tab can advance a pending attempt.

The client resends the tab's private sessionStorage token. Acceptance restores identity. The full `game.started` payload restores the current arena, players, bombs, items, protection and outstanding effects before controls resume. Rejection clears the expired credential and returns to public availability. Explicit leave drops the local credential immediately. A server takeover closes the replaced connection with code 4001 so two tabs with a copied credential cannot repeatedly reclaim the same session. The socket writer sends that close outside the lobby lock.

## Browser and performance verification

The Chrome DevTools runner uses Node's native WebSocket, a temporary Chrome profile, and a loopback HTTP server. The comparison serves the original frontend from Git commit `be901af` and the M5 frontend from the workspace. Each version warms up with a combat scene. Measurements use modern headless desktop Chrome 158 on Windows, a visible 1280 × 720 document at device scale 1, and six windows of about 8.2 seconds each.

A second, test-only animation callback measures consecutive presentation timestamps. FPS uses elapsed frame time. Slow frames exceed 25 ms. A MutationObserver counts DOM mutation records. DevTools provides rendering task and script durations, layout and style counts, layer counts and heap samples. Trace events provide paint and garbage collection counts. Totals include the instrumentation and scene transitions at the boundaries. An idle board, four moving actors, chat, a spectator, and a simulated disconnect with 50 restored chat messages use the same fixture on both revisions. Combat drives 20 Hz snapshots plus placed and exploded events, four adjacent chain-reacting bombs, four destroyed blocks and 18 visible items. During the 600 ms synthetic outage the diagnostic sampler keeps counting display frames while the game loop is stopped.

Each cell shows M4 → M5. The median frame interval was 16.7 ms in every window.

| Scenario | Average FPS | p95 ms | Frames >25 ms (%) | DOM mutations | Layouts |
| --- | --- | --- | --- | --- | --- |
| Idle | 60 → 60 | 16.9 → 16.9 | 0 → 0 | 32 → 49 | 2 → 2 |
| Walking | 59.9 → 60 | 16.8 → 16.8 | 0.2 → 0 | 1921 → 2003 | 2 → 2 |
| Combat and chain | 60 → 60 | 16.9 → 16.9 | 0 → 0 | 2507 → 2598 | 27 → 28 |
| Active chat | 60 → 60 | 16.8 → 16.8 | 0 → 0 | 1952 → 2039 | 34 → 34 |
| Spectator | 60 → 59.9 | 16.8 → 16.8 | 0 → 0.2 | 2172 → 2263 | 28 → 27 |
| Resume and chat history | 60 → 60 | 16.9 → 16.9 | 0 → 0 | 2615 → 2488 | 78 → 28 |

| Scenario | Style recalculations | Main thread ms | Script ms | Paint records | GC events | Peak layers | End heap MiB |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Idle | 2 → 42 | 211 → 267 | 67 → 66 | 8 → 88 | 6 → 4 | 9 → 9 | 1.75 → 1.81 |
| Walking | 488 → 490 | 889 → 1150 | 78 → 95 | 980 → 984 | 7 → 6 | 9 → 9 | 1.6 → 1.56 |
| Combat and chain | 494 → 493 | 1725 → 1622 | 112 → 111 | 1322 → 1375 | 14 → 13 | 57 → 57 | 1.22 → 1.65 |
| Active chat | 520 → 520 | 1103 → 1342 | 109 → 118 | 980 → 980 | 7 → 6 | 10 → 10 | 1.35 → 1.16 |
| Spectator | 494 → 492 | 2009 → 1902 | 117 → 117 | 1335 → 1373 | 11 → 11 | 60 → 59 | 1.75 → 2 |
| Resume and chat history | 544 → 459 | 1920 → 1871 | 113 → 117 | 1305 → 1326 | 10 → 10 | 58 → 58 | 1.27 → 1.62 |

Resume layouts fell from 78 to 28 and DOM mutations from 2,615 to 2,488. Directional and idle poses add occasional writes and paints. Walking and chat consumed more main-thread time in this run, while combat, spectator and resume consumed less. Foreground frame timing stayed close to the existing 60 Hz baseline.

### Live multiplayer results

Four independent Chrome clients completed two consecutive matches through the production Go WebSocket handler. In the instrumented foreground client, 828 gameplay frame intervals averaged **59.4 FPS**, with a 16.7 ms median, 16.9 ms p95 and 0.5% above 25 ms. A client handling 487 WebSocket messages spent a median of 0.2 ms and p95 of 0.8 ms in the application message handler. These timings include JSON parsing and dispatch.

All four clients agreed on the map, chat, movement, damage, spectating, standings and return to the lobby. Disconnecting one socket paused controls until the same identity received the current match. Each active game screen had one scheduled rendering loop and each results screen had zero. A separate deterministic Go replay verified that two browser clients removed the same collected power-up and displayed the updated stat.

After forced garbage collection at the end of rounds one and two, the measured client reported 1.06 and 1.11 MiB of JavaScript heap. DevTools reported 1,942 and 1,940 DOM nodes, with 42 listeners at both checkpoints. The probe itself retains timing samples. These two checkpoints cover repeat-round cleanup and provide a baseline for longer soak tests.

All 40 JavaScript tests passed, and all 28 JavaScript modules passed syntax checking. Go module tidy, formatting, vet, the full Go test suite and the race-enabled suite passed.

## Reproduce

The implementation and its verification are organized as follows.

| Area | Project paths |
| --- | --- |
| Game rendering | `frontend/src/screens/game.js`, `frontend/src/game/{combat,interpolation,keyboard}.js`, `frontend/assets/sprites/arena-actors.svg` |
| Screens and controls | `frontend/src/screens/{landing,multiplayer,results}.js`, `frontend/src/components/{characters,profile,chat,audio-settings}.js`, `frontend/css/{main,game,combat}.css` |
| Audio and recovery | `frontend/src/audio/audio.js`, `frontend/src/net/websocket.js`, `frontend/src/main.js` |
| Session takeover | `backend/internal/lobby/lobby.go`, `backend/internal/ws/handler.go`, and their lobby/HTTP regression tests |
| Test runners | `tests/polish.test.mjs`, `tests/browser/`, `backend/internal/httpserver/browser_test.go` |

Use Go 1.25+, Node 22+ with native WebSocket, and desktop Chrome. Set `CHROME_BIN` to the executable if the runner's platform default does not locate it. Run from the repository root.

```powershell
go mod tidy
go fmt ./...
go vet ./...
go test ./...
go test -race ./...
node --test tests/*.test.mjs
node tests/browser/profile.mjs be901af
node tests/browser/profile.mjs
$env:ARENA_BROWSER_TEST = '1'
go test ./backend/internal/httpserver -run TestDesktopMultiplayer -count=1 -v
```

The workspace profiling command also runs the original M4 browser fixture. The opt-in Go test starts a fresh production HTTP/WebSocket handler on an ephemeral loopback port. It opens four independent clients, registers different skins, selects Forest, synchronizes chat, plays two rounds, exercises spectating and results, and returns everyone to the lobby. It interrupts a live socket and checks input suppression, stable identity, match restoration, one active game loop and audio cleanup. Two clients additionally render the same seeded Go power-up drop and pickup replay. That deterministic check uses test-only timing and drop probability.

## Compatibility and limits

The playable client requires a desktop browser with ES modules, WebSocket, animation frames and modern CSS. Sound requires Web Audio. Automated layout checks cover the arena, controls and chat at 1024 × 768, 1280 × 720 and 1366 × 768. Verification used Chrome on one Windows machine. Firefox, physical speaker output, GPU/device variation, long-duration memory trends and wide-area network conditions remain unmeasured. Hidden tabs are intentionally silent and browsers may throttle their frames. The measurements cannot attribute historical M3/M4 slow windows to a specific cause.

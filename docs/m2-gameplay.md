# M2 — Game map and player movement

This is the M2 baseline. [M3 combat](m3-combat.md) extends the simulation with bombs, mutable blocks, lives, elimination, results, and coordinated return; its protocol additions supersede M2-only restrictions below. Movement, map generation, and ownership remain in use.

M2 replaces the M1 match placeholder with a shared DOM arena, server-authoritative movement, and live snapshots. Registration, profile/skin validation, lobby chat, theme selection, matchmaking, session tokens, same-origin WebSockets, and ping/pong remain available. There are no bombs, explosions, damage, block destruction, power-ups, results, or winner detection.

## Ownership and lifecycle

`lobby.Manager` owns one `game.Game` and serializes **all** access with its existing mutex. The game package has no mutexes or goroutines. The existing WebSocket handler's one shared ticker now runs every 50 ms, advancing lobby deadlines, the active simulation, and snapshot broadcasting. There are no independent player loops or client-authoritative positions.

When the countdown completes, Go freezes the roster/theme, creates the game exactly once, generates its arena, assigns the four spawn corners in registration order, and sends `game.started` to each connected participant. `lobby.state.match` retains the immutable M1 roster metadata. Dynamic positions live only in `game.Game`, not in a second lobby position store.

All reserved players are included in the frozen roster, including disconnected members still within their M1 grace period. A disconnect immediately clears movement intent and marks the game player disconnected. Resume within 30 seconds sends the **current** arena, tick, positions, and connection states; it never regenerates the map or respawns the player. Socket takeover also clears held movement, and a fresh connection starts a new sequence stream. The old socket cannot act on the resumed player.

On expiration or explicit leave, the member's lobby reservation is released, while the frozen game player remains at the same position with `permanentlyDisconnected: true`. This is a lifecycle flag, not combat elimination. Remaining players continue moving; no winner or results logic runs. A visitor receives “Match in progress” until the existing M1 empty-lobby cleanup applies: once every member permanently leaves, the game is discarded and the lobby becomes available. M2 adds no full match reset/results flow.

## Arena generation and coordinates

Maps contain 15 columns × 13 rows. Tiles are a row-major flat array indexed by `y * columns + x`, with string types `empty`, `wall`, and `block`.

- Every outer boundary tile is a wall.
- Interior tiles at even column/even row intersections are fixed walls.
- Other valid tiles have a 50% chance of containing a block, excluding spawn safety routes.
- Every corner clears the spawn and two tiles in each inward escape direction. These safety rules apply even when fewer than four players join.
- Each match receives a fresh server random seed. `Generate(seed)` is deterministic for reproducible tests. The actual tile array, not a client-generated seed interpretation, is sent to clients.

Positions are continuous **tile units at the player's center**. X increases rightward; Y increases downward. Spawn centers are `(1.5, 1.5)`, `(13.5, 11.5)`, `(13.5, 1.5)`, and `(1.5, 11.5)`. Classic, Forest, and Desert share generation/collision rules; only their CSS colors/textures differ. The M1 SVG landscape assets remain theme previews, and its original character assets are reused in game.

The generator guarantees local escape paths, not a fully open route between corners. Blocks are solid throughout M2; their destruction belongs to M3.

## Movement, collisions, and fixed simulation

Go still advances at fixed 50 ms steps (20 Hz), with base speed unchanged at 3 tiles/second. Receipt-timed input edges split each step into server-measured intervals, preserving short taps. Movement slices are at most 10 ms; combat and snapshot simulation remain 20 Hz. Effective speed accompanies every player snapshot. Neither browser FPS, client timestamps nor packet count can increase authoritative speed.

The collision box is one full tile, centered on the player's coordinates. Swept axis-aligned collision clamps movement to obstacle faces; walls, blocks, and positions outside the map are solid. Held movement stops naturally at an obstacle and resumes when a new valid direction permits motion. There is no diagonal input. Centering and buffered turns use the same movement budget as straight travel. Turns within 0.35 tile of an open intersection can align to it. A straight approach blocked by the edge of a one-tile doorway can slide toward its center if the centered path is clear. Players do not collide with one another in M2.

Simulation catches up in fixed steps after ordinary scheduler jitter. After a server stall it processes at most five steps (250 ms) and drops older backlog, avoiding large teleports and unbounded catch-up work. A stalled server can therefore temporarily slow simulation; clients never compensate by submitting larger movement distances.

Inputs select only the session owning the sending socket. Client `playerId`, `x`, `y`, speed, or timestep fields have no authority. Sequences must be integers from 1 through 9,007,199,254,740,991. Stale/duplicate sequences are ignored. The per-player token bucket permits 40 changes/second with a burst of 40, persists across reconnects, and always permits a newer valid release so rate limiting cannot leave movement held.

## WebSocket contract

All M0/M1 events keep their envelope `{ "type": "...", "payload": {} }` and behavior. M2 adds the following contract. Timestamps are Unix milliseconds; positions/speed use tile units.

Client → server:

```json
{
  "type": "game.input",
  "payload": { "sequence": 42, "direction": "right", "moving": true }
}
```

Valid directions are `up`, `down`, `left`, and `right`, including for `moving: false`. `sequence`, `direction`, and a boolean `moving` are required. Releasing the final held movement key sends `moving: false`; the last valid direction is retained. Snapshots distinguish accepted `sequence` from simulated `processedSequence`. See [movement timing and validation](movement-responsiveness.md) for the additional prediction fields and acknowledgement contract.

Server → client, initial game or session resume:

```text
game.started.payload = {
  id,                       // Match ID, preserving M1's field
  matchId,                  // Same ID, also used by snapshots
  mapId,                    // starlight | frost | candy
  startedAt,                // Original match start time
  arena: {columns: 15, rows: 13, tiles: ["wall", ...]},
  tick,
  serverTime,               // Time of the current simulation sample
  players: [PlayerState, ...]
}
```

Periodic server snapshots (nominally 20/second, only to active participants):

```text
game.snapshot.payload = {matchId, tick, serverTime, players: [PlayerState, ...]}

PlayerState = {
  id, nickname, skinId,
  connected,
  x, y,
  direction,
  moving,                   // Actual movement in the last step, false at obstacles
  sequence,                 // Last accepted input on this connection
  processedSequence,        // Last input edge applied at/before this sample
  inputReceivedAt,          // Server application time of that edge
  inputDirection, inputMoving, // Simulated intent, distinct from accepted intent
  travelDirection, speed,   // Buffered-turn state and effective tiles/second
  permanentlyDisconnected
}
```

On resume, `game.started` includes current positions and resets the owner's accepted sequence to `0`; the browser can start sending at `1` again. The frozen identity/theme is preserved. Incoming data remains subject to M0's 4 KiB message limit.

Errors retain `{code, message}` in `server.error`. Movement adds `invalid_input`, `invalid_direction`, `input_rate_limited`, and `not_in_match`; unidentified sockets receive the existing `not_registered`. Bad field types, fractional/negative/missing sequences, missing/non-boolean movement, and invalid directions cannot mutate authoritative positions.

## Frontend rendering and input

`screens/game.js` builds static tiles once per match using the unchanged Mini-Framework's `element` builders. Actor elements, nicknames, HUD, connection indicators, attributes, transforms, and events also use its public API. The original skins and shared chat panel are reused; chat moves between lobby and game without losing its handlers/history.

`game/interpolation.js` buffers up to 20 distinct simulation times, rejecting wrong-match and stale state sequences. Remote players render with an 80 ms buffer, a monotonic playback clock and bounded clock corrections. Equal-time combat updates do not affect clock estimation. Remote buffer underruns freeze safely. `game/prediction.js` predicts only the local player, replays bounded input durations and reconciles against processed acknowledgements. `game/movement.js` mirrors Go collision and buffered-turn rules using shared fixtures. The server remains authoritative.

The map is never rebuilt by the animation loop. Actors update CSS transforms only when coordinates change; direction/connection/HUD text only updates when those values change. Arena size derives from viewport width/height, with chat at the side on desktop and below on narrow layouts. The map remains fully visible without page scrolling at the verified 1280×720 desktop and 527×722 narrow test sizes. Very short windows may need more space for readable controls/chat; touch controls are not included.

`game/keyboard.js` sends input changes, not per-frame packets. WASD/arrows work continuously, the last pressed key wins, and releasing it restores any still-held direction. Browser key repeats are ignored. Input is not captured from text fields/contenteditable elements. Focus into chat, window blur, hidden pages, disconnect, and leaving the screen clear held keys. Listeners and the animation callback are removed/cancelled when inactive. Space places a bomb in M3, once per deliberate press.

## Run and verify

From the repository root:

```sh
go mod download
go run ./backend/cmd/server
```

Open `http://localhost:8080` in 2–4 fresh tabs. Register unique nicknames/skins and choose a theme as leader. With two/three players, wait for the initial 20-second period and the 10-second countdown; four connected players start the countdown immediately. Once in game:

1. Compare tiles and the unique corner spawns in every tab.
2. Hold WASD/arrows and watch that player in another tab. Test fast direction changes, walls, blocks, and boundaries.
3. Type movement letters into chat and send with Enter or Send; the character should remain stopped while typing.
4. Refresh within 30 seconds: identity, map, and position should be restored. Navigate away to observe reconnecting status, then expiration/permanent-disconnect status after 30 seconds.
5. A new visitor cannot register during the match. Use Leave match in each remaining registered tab to release the shared lobby after testing.

Automated checks:

```sh
go mod tidy
go fmt ./...
go vet ./...
go test ./...
go test -race ./...
node --test tests/frontend-game.test.mjs
```

Run `node --check` on frontend `.js` modules for syntax checks. Node is only a development/testing tool; the app has no JavaScript package dependencies or build step.

Go tests cover seeded maps and safety paths, 2–4 unique spawns, four directions and fixed speed, swept wall/block/boundary collisions, releases and turns, sequence validation/order, rate limits, identity association, simultaneous inputs/ticks, current-state resume, stopped/permanent disconnects, matching snapshots, and a real four-socket countdown/game/chat/resume exchange. The existing M0/M1 tests remain unchanged and pass. Frontend tests cover held-key precedence, repeats, typing/focus/visibility cleanup, aliases/Space, and timestamp interpolation/stale-snapshot rejection.

Browser verification exercised four-player matchmaking, matching tiles and spawns, held movement in all four directions, direction changes, obstacle stops, remote position updates, in-game chat, refresh with stable map/position, disconnect status/expiration, and active-match registration blocking. No browser console errors were captured. Visible-tab frame diagnostics sampled 60 FPS with a 16.9 ms p95 frame interval; some automation/background samples were throttled. Diagnostics are available as a read-only `data-frame-stats` attribute on the arena and add one attribute write/second. A full DevTools performance trace and cross-browser/network-latency profiling were not collected; the sample is not a general 60 FPS guarantee.

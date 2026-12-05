# M3 — Bomb combat, elimination, and results

The results return policy below is superseded by [rematch voting and exit](rematches.md).

M3 extends M0–M2 with authoritative bombs, chain reactions, destructible blocks, damage, lives, spectators, standings, and another-round transitions. All shared state remains in Go under the lobby manager's existing mutex. One 50 ms ticker drives matchmaking and the game; bombs have no individual goroutines or timers. The Mini-Framework and buildless frontend are unchanged.

## Rules and configurable defaults

`game.Config`, `DefaultConfig()`, and `NewWithConfig(...)` define server-side balancing. Production `New(...)` uses these defaults:

| Rule | Default |
| --- | --- |
| Fuse | 2 seconds |
| Active bomb capacity | 1 per player |
| Flame range | 2 tiles per cardinal direction |
| Visible flames | 400 ms |
| Initial lives | 3 |
| Damage invincibility | 1.25 seconds |

All players receive the same initial values. No power-ups, upgrades, bomb movement, passing, pushing, remote detonation, ghost mode, or revival are implemented.

## Placement, movement, and detonation

Space sends one placement request per deliberate press; keyboard repeats and typing in chat cannot place bombs. The server selects the player from the authenticated socket and uses `floor(x), floor(y)` of that player's center coordinates. Client owner IDs, coordinates, damage, and explosion reports have no authority. Bombs require empty tiles, a connected/non-eliminated participant, free capacity, and a tile without another bomb. Requests are limited to one per 100 ms per player, including unsuccessful requests after the initial eligibility checks.

Bombs use stable match-scoped IDs, an owner, tile coordinates, range, and an absolute `explodeAt` timestamp. They are solid obstacles. Every living player overlapping the tile when the bomb appears, owner or not, initially ignores it in collision checks (the bomb's `passage` list). Each player's permission is irreversibly revoked as soon as their entire one-tile collision box stops intersecting the bomb tile, so nobody is trapped by a bomb placed under them. Approaching players are blocked. A pushed bomb clears its passage list. Placed bombs remain live if their owner disconnects or is eliminated.

Each simulation step moves players, revokes exited passage permissions, expires old flames, resolves due bombs and chains, applies damage, then determines the result. Fuse/flame boundaries are quantized to the 50 ms step. A bomb placed into existing flames chains on the next step. Capacity is released at detonation rather than at flame expiration.

Blast propagation includes the origin and proceeds up/down/left/right to the configured range. Walls stop a ray without receiving flames. A block receives flames, is destroyed, and stops the ray. Another bomb receives flames, stops that ray, and enters the same-step detonation queue. The queue starts in placement order, uses fixed direction order, and marks each bomb detonated once. All blasts in a step see the same pre-wave wall/block layout: destroying a block cannot let another same-step ray pass through it. Block changes apply in row-major order and count only once, with the first reaching bomb receiving credit.

Destroyed blocks immediately become empty authoritative tiles; walls never change. Snapshots include cumulative destroyed cells and a map revision for recovery from missed effects. `game.started` on resume contains the updated full arena.

## Damage, spectators, and completion

Every live participant, including one temporarily disconnected within the 30-second grace period, can be hit when their collision box intersects a flame tile. At most one hit is applied per player in a step. Overlapping flames therefore remove one life, not several. Damage starts 1.25 seconds of invincibility; further hits are ignored until the deadline. The first intersecting flame in deterministic creation order supplies elimination credit; self-eliminations do not award a kill.

At zero lives, the server marks the player eliminated, clears movement intent, and rejects movement and bombs. Their socket stays connected and receives all game updates and chat. The frontend removes their active character visually, shows a spectator notice and remaining-player count, and keeps rendering the match. There is no player-to-player collision in the existing movement model, so an eliminated character cannot block anyone.

Grace-period expiry or explicit permanent leave forfeits that player's active combat slot. All damage/forfeits for a step are processed before deciding the winner. One remaining active participant wins; zero produces a draw. A temporarily disconnected survivor still counts as active until eliminated or expired. Completion freezes the result exactly once, clears every player's movement intent, and rejects subsequent gameplay actions. Stats include bombs placed, blocks destroyed, and credited eliminations.

Standings put the survivor first, then later eliminations before earlier ones. Players eliminated at the same timestamp share a rank; registration order breaks display-order ties. Result records are immutable and identical for every client. Reconnection after completion restores the same result.

## Coordinated return policy

Each results screen remains visible until a coordinated return is possible. Clicking **Return to lobby** marks that session ready and changes its button to **Ready for lobby**. It does not create a separate room or start an independent match. Once every still-reserved member is ready, Go simultaneously returns all members to the one shared lobby. A disconnected member must reconnect and choose Return or expire after the existing 30-second window. Readiness survives refresh/reconnection and duplicate return requests are idempotent.

The transition discards the old game, bombs, flames, destroyed map, lives, statistics, result, and readiness set. Nicknames, skins, identities, valid tokens, registration-order leadership, selected theme, and chat are preserved. A fresh 20-second waiting period begins; the existing four-connected-player rule immediately starts a 10-second countdown. The leader can select the next theme during this waiting/countdown phase. A new game gets a new match ID and random map. There is still only one ticker and at most one active game.

Returning requires the completed `matchId`; stale previous-round returns cannot reset a later match. Current frontend input/bomb requests also include the match ID. For M2 protocol compatibility it remains optional on `game.input` and `game.bomb`, but a supplied wrong ID is rejected. New registration remains blocked while either an active match or its coordinated results phase occupies the shared lobby. The prior empty-lobby cleanup still discards the game when every session permanently leaves.

## Protocol additions

All events retain `{ "type": "...", "payload": {} }`; times are Unix milliseconds and coordinates are tile units. Existing M0/M1/M2 fields/events remain supported.

Client → server:

```json
{"type":"game.bomb","payload":{}}
```

The current frontend sends `{matchId}` for bomb requests. Placement never accepts authoritative coordinates or an owner ID.

```json
{"type":"game.return_to_lobby","payload":{"matchId":"the-completed-match-id"}}
```

Server → client:

```text
game.event.payload = {
  id, matchId, sequence, serverTime,
  event: "bomb.placed" | "bomb.exploded" | "block.destroyed"
       | "player.damaged" | "player.eliminated",
  data: event-specific object
}

bomb.placed.data = {id, ownerId, x, y, explodeAt, range}
bomb.exploded.data = {id, bombId, ownerId, tiles: [{x,y},...], expiresAt}
block.destroyed.data = {x, y, revision}
player.damaged.data = {playerId, remainingLives, invincibleUntil}
player.eliminated.data = {playerId, reason: "explosion" | "disconnected"}

game.ended.payload = {
  matchId, winnerId, draw, endedAt,
  standings: [{id, nickname, skinId, connected, rank, lives, eliminated, stats}, ...]
}
stats = {bombsPlaced, blocksDestroyed, eliminations}
```

`winnerId` is an empty string for a draw. The server queues ordered combat events, a complete snapshot, and one terminal `game.ended` announcement. A resumed participant also receives the existing terminal result, without re-running completion.

`game.snapshot` and the snapshot embedded in `game.started` now add:

```text
stateSequence, eventSequence,
status: "playing" | "ended",
activePlayers,
bombs: [{id, ownerId, x, y, explodeAt, range, passage}, ...],
flames: [{id, bombId, ownerId, tiles: [{x,y},...], expiresAt}, ...],
mapRevision,
destroyedBlocks: [{x,y}, ...],
result?                         // Same immutable result as game.ended
```

Player snapshots add `lives`, `eliminated`, `invincibleUntil`, `bombCapacity`, `flameRange`, and `stats`. Bomb `passage` (player IDs still allowed to walk off the bomb) and simulated movement intent are now broadcast for local collision prediction; request cooldowns and session tokens remain private. All permissions and game outcomes remain server-authoritative. Snapshots carry all current entities and combat state; effects are not required to reconstruct the world. See [movement timing and reconciliation](movement-responsiveness.md).

`stateSequence` increases for actions/state changes as well as simulation ticks, so a bomb placed between ticks cannot be discarded as a duplicate same-tick snapshot. `eventSequence` increases monotonically within a match. The frontend ignores old/wrong-match snapshots/events and reconciles entities by ID; a resume seeds the event cursor from the full snapshot.

`lobby.state` adds `returnedPlayerIds` and an optional `result`, with `status: "ended"` during results. New errors retain `server.error {code,message}` and include `spectator`, `match_ended`, `match_not_ended`, `wrong_match`, `invalid_bomb_tile`, `bomb_tile_occupied`, `bomb_capacity`, and `bomb_rate_limited`. Malformed return IDs use `invalid_payload`.

## Frontend and performance

`game/combat.js` reconciles bomb/flame layers and changed tile builders using the unchanged Mini-Framework. Pixel bombs have fuse animations, flame cells form the authoritative cross, destroyed blocks animate away, invincibility flashes, and elimination fades the character. Reduced-motion preferences disable these animations. HUD life indicators update from authoritative snapshots; spectators retain the animation loop and chat while their keyboard controller is removed. Match completion removes the keyboard/RAF and clears combat effect nodes. The results screen renders server standings as plain text with the original skins.

Movement still interpolates server snapshots through `requestAnimationFrame`; combat does not rebuild the static map every frame. Bombs/flames use stable DOM nodes and changed blocks update once. No Canvas, WebGL, new frontend framework, power-up generation, or per-bomb timers are used.

## Verification

Run from the repository root:

```sh
go mod tidy
go fmt ./...
go vet ./...
go test ./...
go test -race ./...
node --test tests/frontend-game.test.mjs
```

Also syntax-check frontend JavaScript with `node --check`. Run the app with `go run ./backend/cmd/server`, then open `http://localhost:8080` in 2–4 fresh tabs.

Automated tests cover placement/authentication/capacity/tile conflicts, owner full-exit collision, fuse/flame deadlines, propagation/range, walls/blocks, same-wave blocking, deterministic chains and unique detonations, overlapping damage, exact invincibility boundaries, elimination/spectator restrictions, draws and winners, result immutability, coordinated returns, preserved identity, fresh-round resets, stale-round rejection, combat resume, and existing M0–M2 behavior. Frontend tests cover deliberate Space presses, typing/repeats/cleanup, same-tick state ordering, and the existing keyboard/interpolation behavior. Real WebSocket tests verify authenticated bomb broadcasts in addition to prior map/movement/chat/resume checks.

For browser testing, compare bomb IDs/positions across tabs, try leaving and re-entering your bomb tile, watch block changes/lives in other tabs, refresh during a fuse, lose three lives and use spectator chat, complete a match, return at different times, and start another round. Chain reactions and simultaneous-draw timing also have deterministic automated coverage.

Actual four-tab verification covered matching bomb IDs/positions, owner exit/re-entry blocking, damage/lives, block destruction, spectator chat, recovery during a fuse, shared victory/defeat standings, staggered readiness, refresh during results, a fresh round with preserved identities, safe blast escapes, and a chain that detonated the newer bomb approximately 465 ms after placement. The tested game view fit 1280×720 without page scrolling. No browser console errors were captured in the checked result tab. Visible frame samples ranged from 23–60 FPS under automation (a later quiet sample showed 60 FPS, p95 16.9 ms); a sustained combat-rate guarantee, full DevTools performance trace, and cross-browser/network profiling remain unverified. Simultaneous-draw timing was verified automatically rather than staged in the browser.

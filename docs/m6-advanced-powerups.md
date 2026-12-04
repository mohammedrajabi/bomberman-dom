# M6.1 — Advanced power-ups

M6.1 extends M4's authoritative drop and pickup system. The Go simulation still runs at 20 Hz, movement speed is unchanged, and the existing DOM renderer, prediction, reconciliation, remote interpolation, audio, settings, respawning and rematches remain in use. No frontend dependencies, independent animation loops, per-bomb timers or production debug endpoints were added. AI, teams, ghost mode and death drops are outside this milestone.

## Rules and interactions

| Item | Effect |
| --- | --- |
| Bomb Push | Moving into a bomb attempts a one-tile push in the movement direction. The server rejects destinations outside the arena or occupied by walls, blocks, bombs or any living player's collision box. Ownership, range and original deadline remain unchanged. |
| Bomb Pass | Ignore bomb collision, including several adjacent bombs. Walls and blocks remain solid. Normal owner escape behavior still works without this ability. |
| Block Pass | Ignore destructible block collision without destroying blocks. Walls and map boundaries remain solid. Bomb placement inside a block is still rejected. |
| Detonator | Press **E** to trigger the oldest untriggered bomb owned by the player. Bindings are customizable in the global Settings panel. Capacity and blast propagation are unchanged. |
| Extra Life | Add one life, up to five. Players still start with three. Collection never revives eliminated players or changes the invulnerability deadline. |

Abilities start false, persist through damage and session resumption, and reset for a new match. Duplicate permanent abilities are consumed without another effect. Extra Life at five lives is also consumed without an effect. Existing capped Bomb Up, Flame Up and Speed Up behavior is preserved. Only living, connected, non-respawning players collect items. Collection order remains deterministic in roster order; there are no client collection claims. Newly revealed items retain M4's flame-wave protection, and later blasts destroy exposed items normally.

With both Bomb Push and Bomb Pass, movement first attempts a valid push. If blocked, Bomb Pass still allows walking through the bomb. Pushes are inferred only from actual forward motion, never from read-only buffered-turn collision probes. Disconnected but living players still occupy a destination until their slot is permanently removed. Competing pushes are serialized in the normal simulation order. A bomb due to explode can move in that tick and explode from its new authoritative tile. Passing through bombs or blocks gives no explosion immunity.

Bombs placed after acquiring Detonator capture a **15-second maximum lifetime** instead of the normal two-second fuse. This safety deadline is a custom design choice for match progression. Manual detonation or chain reactions can end them sooner. Earlier bombs keep their original two-second deadline, including when the owner collects Detonator later. Manual requests mark the selected bomb triggered; the next simulation tick resolves it through the existing explosion and chain-reaction code. Requests are validated against connection, life, elimination, ability and a 100 ms action rate limit. The client never chooses a bomb ID or position.

## Configuration

`game.DefaultConfig()` centralizes gameplay settings. These are Go configuration fields/constants, not new environment variables.

| Setting | Default |
| --- | --- |
| `Config.Fuse` | 2 seconds |
| `Config.DetonatorLifetime` | `DefaultDetonatorLifetime`, 15 seconds |
| `Config.Powerups.DropChance` | 0.30 per destroyed block |
| `Config.Powerups.Weights` | Ordered `[]DropWeight{Type, Weight}` below |
| `game.MaxLives` | 5 |

The Detonator lifetime must be at least one simulation step; zero selects the default. A nil weights slice selects the default distribution. Nonpositive weights are ignored; an empty or all-zero distribution disables item selection. Use the supported type names below when configuring weights.

| Type | Weight | Share of successful drops |
| --- | --- | --- |
| `bomb` | 20 | 20% |
| `flame` | 20 | 20% |
| `speed` | 20 | 20% |
| `bomb-push` | 10 | 10% |
| `bomb-pass` | 10 | 10% |
| `block-pass` | 10 | 10% |
| `detonator` | 5 | 5% |
| `extra-life` | 5 | 5% |

Weights select the item only after the separate 30% drop roll. At most one item is revealed per block. The original three upgrade increments and caps remain unchanged. This distribution supersedes M4's equal three-item selection.

## Protocol and input lifetime

The existing JSON envelope, match IDs, snapshot `stateSequence`, event sequence and bounded WebSocket queues are unchanged. Added client message:

```json
{"type":"game.detonate","payload":{}}
```

The actual frontend includes the existing match/life guards on all combat requests. `game.input`, `game.bomb` and `game.detonate` now support `lifeSequence`, a monotonic damage epoch. `lives` remains accepted for older clients. A life gain leaves this epoch unchanged, so a pending key release stays valid. Damage increments it, rejecting pre-respawn inputs even if a later Extra Life makes the numeric life count repeat. Match IDs continue rejecting previous-match commands. Ability flags and coordinates sent by clients are never used as authority.

Snapshots and `game.started` include flat player booleans `bombPush`, `bombPass`, `blockPass`, `detonator`, plus `lives` and `lifeSequence`. `game.started.maxLives` supplies the HUD cap. Bomb state includes `manual`, `triggered`, current tile and existing projected `reach`/deadline. Resume supplies all of these through the existing full match state.

New ordered `game.event` names:

- `bomb.pushed` carries the complete updated bomb, including authoritative projected blast tiles.
- `bomb.detonated` carries the selected triggered bomb. The existing `bomb.exploded` event follows when the simulation resolves it.
- `player.life_added` carries `playerId` and `lives` only when a life was actually gained.
- Existing `powerup.collected` now also carries the collector's abilities and lives alongside upgraded stats.

No separate push message or recurring ability messages were added. Expected empty/rate-limited detonation attempts remain silent in the game UI; unexpected errors retain the existing error path.

## Rendering and controls

Five original pixel SVGs live in `frontend/assets/sprites/up-*.svg`. Items reuse the existing collection effects. The HUD reserves a compact icon row, shows only owned abilities, updates lives immediately and pulses on life gain. The Detonator hint uses the saved binding. Old saved controls retain their bindings and FPS preference; migration adds E if free, otherwise the first available fallback letter.

Pushed bombs retain their DOM node and slide with a 120 ms transform transition. Their fuse animation keeps its original duration. The warning overlay immediately shows the authoritative destination projection, including refreshed projections for other bombs. Manual bombs have a distinct visual cue and flash on triggering. Reduced-motion preferences suppress sliding. Removed bombs and screen cleanup use the existing renderer teardown.

Prediction mirrors pass collisions but waits for authoritative bomb pushes. This can produce a brief correction when first pushing under latency, while avoiding speculative movement of shared bombs. Collision rebases happen when pass abilities change. Damage epochs and respawning snap/reset prediction and interpolation; increasing lives does not. Held movement through respawn and focus-loss cleanup remain intact. Detonation fires once per deliberate key press, ignores chat/settings, and is gated during disconnect, waiting to respawn, elimination and results.

## Changed structure

```text
backend/internal/game/
  abilities.go                   ability flags, validated pushes and detonation
  powerup.go                     weighted selection and authoritative collection
  {bomb,motion,explosion}.go      collision, captured fuse and triggered explosions
  {player,damage,game}.go         damage epoch and snapshot metadata
  advanced_powerup_test.go        deterministic rules and interaction regressions
  advanced_browser_test.go        test-only engine/WebSocket fixture
backend/internal/lobby/
  lobby.go                       game.detonate routing and life-epoch guards
  advanced_test.go                protocol validation, resume and actual rematch reset
frontend/
  assets/sprites/up-*.svg         five original icons
  src/game/                      keyboard, preferences, collision, prediction,
                                 interpolation and combat entity updates
  src/screens/game.js            abilities HUD, controls and damage-epoch handling
  src/components/game-settings.js detonation key customization
  src/main.js                    expected action rejection handling
  css/{game,combat}.css           reserved HUD row, icons and bomb feedback
tests/
  advanced.test.mjs               keyboard lifecycle and icon checks
  {movement,settings}.test.mjs    shared collision, life gain and migration regressions
  fixtures/movement.json         shared Go/JS pass-collision cases
  browser/advanced.mjs            four-client live advanced scenarios
  browser/{multiplayer,profile}.mjs
  browser/scenario.js             consecutive matches and extended renderer profile
```

## Verification

All required Go commands passed: `go mod tidy`, `go fmt ./...`, `go vet ./...`, `go test ./...`, and `go test -race ./...`. All **60 JavaScript tests** passed. All **38 JavaScript modules** under `frontend` and `tests` passed `node --check`.

Go regression coverage includes the weighted selection boundaries, drop chance, all abilities and duplicates, caps, collection eligibility, unchanged protection deadline, simultaneous pickups, blocked/competing pushes, pushing an expiring bomb, multi-bomb passage, block destruction with a player inside, prohibited block placement, pass abilities without immunity, ownership/order/fuse capture, safety deadlines, chain reactions, disconnected/eliminated actions, ability restoration and actual rematch resets. Shared movement fixtures run in both Go and JavaScript. Frontend tests cover binding migration/conflicts, held-key repeat and cleanup, life-gain input preservation, damage-epoch resets and prediction collision rebasing.

Two complementary Chrome checks passed on Windows with Chrome 158:

- The production HTTP/WebSocket handler ran four independent clients through two consecutive matches, registration, chat, prediction, reconnect, spectating, results/rematch votes, exits, settings/FPS, audio and cleanup. The fixture now counts damage events and handles Detonator during self-elimination, so optional life/fuse pickups do not invalidate the test. A seeded two-client replay also synchronized a Go drop and collection. Round-end sampled heaps were 1.23 and 1.25 MB, with 63 JS listeners in both rounds.
- A separate test-only deterministic Go engine/WebSocket fixture ran four actual app clients through block destruction/drop/collection, synchronized pushing and projected warnings, spectator visibility, reconnect immediately after a push event, stale snapshot rejection, both passage abilities, Extra Life/HUD, manual bombs surviving the normal fuse, E-triggered chain reactions, and fresh-match reset. No browser console exceptions were observed. This fixture controls map/drop availability rather than adding production grants; production message validation is covered by the lobby tests and the production browser run.

Reproduce from the repository root with Go 1.25+, Node with native WebSocket support, and Chrome (`CHROME_BIN` can override its location):

```powershell
go mod tidy
go fmt ./...
go vet ./...
go test ./...
go test -race ./...
node --test tests/*.test.mjs
Get-ChildItem frontend,tests -Recurse -File -Include *.js,*.mjs | ForEach-Object { node --check $_.FullName }
$env:ARENA_BROWSER_TEST = '1'
go test ./backend/internal/httpserver -run TestDesktopMultiplayer -count=1 -v
$env:ARENA_ADVANCED_BROWSER_TEST = '1'
go test ./backend/internal/game -run TestAdvancedMultiplayerBrowser -count=1 -v
node tests/browser/profile.mjs cd4125e
node tests/browser/profile.mjs
```

The profiling command serves the selected revision without changing the worktree. The advanced scene runs only against the workspace. Production randomness is tested statistically/deterministically in Go; controlled browser phases ensure every rare ability is exercised reliably.

## Performance observations and limits

Measurements use actual animation-frame presentation intervals and Chrome DevTools layout/style/task/paint metrics. Baseline is pre-M6.1 commit `cd4125e`, with M5 and all intervening fixes. Renderer scenes run at 1280 × 720 for approximately 8.2 seconds after warm-up. Advanced adds four moving players, visible items of all eight types, manual bombs, several pushes, changed warning projections, block destruction and a chain reaction. Measurements are local samples, not a cross-device 60 FPS guarantee.

The final workspace profile was followed immediately by a fresh baseline run. Each cell lists baseline → M6.1. Layout and paint numbers are totals over each window, not per frame.

| Scene | FPS | p95 ms | Layouts | Paints | Main-thread task ms |
| --- | --- | --- | --- | --- | --- |
| Idle | 60 → 60 | 16.8 → 16.8 | 2 → 2 | 82 → 88 | 378 → 393 |
| Walking | 60 → 60 | 16.8 → 16.8 | 2 → 2 | 982 → 982 | 1750 → 1751 |
| Combat | 60 → 60 | 16.9 → 16.8 | 28 → 28 | 1332 → 1366 | 2617 → 3137 |
| Chat + movement | 60 → 60 | 16.8 → 16.8 | 34 → 34 | 984 → 982 | 1795 → 2506 |
| Spectator | 59.8 → 59.4 | 16.9 → 16.8 | 28 → 28 | 1327 → 1395 | 3572 → 3483 |
| Resume | 60 → 60 | 17.0 → 16.9 | 28 → 29 | 1302 → 1346 | 3546 → 3626 |
| Advanced (new workload) | 59.9 | 16.8 | 53 | 1386 | 3883 |

The advanced window recorded 492 style recalculations, 3486 observed DOM mutations, 223 ms of script time, 59 peak layers and 1.43 MB sampled JS heap. It includes deliberate entity churn and more moving bombs than the equivalent combat scene. The original M4 renderer fixture also passed HUD/pickup/destruction/stale-snapshot/resume checks.

These samples show no substantial presentation-rate regression, with approximately the same layout counts in equivalent scenes. They do show higher task time in combat/chat and some additional paints. Attribution needs longer controlled profiling: an earlier baseline run measured only 1441 ms in combat versus 2617 ms in the adjacent repeat, while both presented at 60 FPS. Host load, warm-up and trace overhead may contribute; these measurements do not prove zero CPU regression. Slow-frame shares were 0–0.6% in the final workspace scenes, including 0.2% for advanced.

The production four-client foreground gameplay sample measured **60 FPS**, **16.9 ms p95**, with zero frames above the runner's slow-frame threshold. Its 511 application WebSocket handlers measured 0.1 ms median and 0.5 ms p95. The final deterministic advanced four-client run measured **49.5 FPS / 33.4 ms p95**, 38 layouts, 458 style recalculations, 1092 ms main-thread task time and 2.33 MB sampled heap over its scenario window. Earlier four-client runs varied substantially, including 16.1 FPS in one production foreground sample and 52.8 FPS / 33.3 ms p95 in the advanced fixture. These observations show substantial sample variability and may involve machine/browser contention; the cause is not established by these tests. Isolated renderer measurements separate scene cost from concurrent clients, networking and automation.

Physical keyboard feel under WAN latency, Firefox/other browsers, low-end GPUs, extended memory soak and production network jitter remain unverified. No performance result here establishes universal consistent 60 FPS. Client prediction intentionally waits on shared bomb pushes; the 120 ms slide is cosmetic and the server collision tile moves immediately. Configuring invalid/unknown drop type strings is unsupported. The 15-second Detonator deadline and push-first interaction are explicit initial balancing choices.

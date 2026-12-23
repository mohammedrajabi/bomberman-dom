# M4 power-ups

Destroying a block gives it one 30% chance to reveal an item on its tile. Bomb Up, Flame Up and Speed Up have equal odds. The match uses its own seeded Go random generator. Blocks destroyed in one explosion wave roll in row-major order, once each, including blocks hit by multiple bombs.

| Pickup | Starting value | Gain | Maximum | Applies to |
| --- | ---: | ---: | ---: | --- |
| Bomb Up | 1 | 1 | 5 | Simultaneously active bombs owned by the collector |
| Flame Up | 2 | 1 | 6 | Cardinal range in tiles, recorded when each bomb is placed |
| Speed Up | 3 | 0.5 | 5 | Authoritative movement speed in tiles per second |

Change the drop probability, increments and caps in `Config.Powerups`. The production defaults are in `defaultPowerups()` in `backend/internal/game/config.go`. The initial capacity and range come from the existing combat config and the initial speed from the movement package's `Speed` constant. HUD caps come from the server. Speed changes use the existing movement prediction and reconciliation path.

## Collection and blast order

1. Go advances movement and resolves the whole chain of detonations against the pre-wave map.
2. The blast destroys existing items it reaches. Walls and blocks still stop propagation. Items neither block movement nor stop flames.
3. Go removes destroyed blocks and rolls for drops. An item appears immediately and becomes collectible at its originating flame's expiry. A later detonation can destroy the item even during this reveal period.
4. Go resolves damage and the match result. During continuing matches, it awards each eligible item to the first living, connected player in roster order whose center occupies the tile at the end of the tick. An exact tile boundary belongs to the higher coordinate. The server removes the item even when the collector is at the relevant cap.
5. Upgrades take effect at that simulation boundary. Existing bombs keep their stored range. Damage and temporary disconnection preserve upgrades. The terminal tick clears loose items and ends collection. A new match gets fresh players, default stats and an empty item list.

## WebSocket additions

The existing ordered `game.event` envelope carries the match ID, event sequence, server time, event name and `data`. Go assigns item IDs. The browser sends ordinary movement input to reach an item.

| Event | Data |
| --- | --- |
| `powerup.spawned` | `id, type, x, y, activeAt` |
| `powerup.destroyed` | The same item fields |
| `powerup.collected` | Item fields plus `playerId, bombCapacity, flameRange, speed` after applying the upgrade |

The item type is `bomb`, `flame` or `speed`. `activeAt` is server Unix time in milliseconds. The collection event doubles as the stat update. The following authoritative snapshot supplies each player's HUD values. Both `game.snapshot` and the snapshot embedded in `game.started` include the complete `powerups` array and player stats. Start and resume also include `upgradeLimits: {bomb, flame, speed}`. Match IDs, state sequences and event sequences guard against outdated data. Stable item IDs let the renderer add or remove individual nodes between snapshots.

## Implementation and verification

- `backend/internal/game/config.go` holds the balance values. `powerup.go` owns drops, collection and blast damage to items. `bomb.go`, `game.go` and `explosion.go` integrate configuration, snapshots and fixed-step processing.
- `frontend/src/game/combat.js` and `frontend/css/combat.css` manage item nodes, idle motion, pickup effects and reduced motion. The three original icons are `frontend/assets/sprites/up-{bomb,flame,speed}.svg`.
- `frontend/src/screens/game.js` updates each player's HUD when its displayed stats change. `screens/multiplayer.js` identifies the milestone in the lobby.
- `backend/internal/game/powerup_test.go` covers seeded drops, same-wave hits, blast protection, collection boundaries, contention, caps, bomb range at placement, upgraded movement at walls, disconnects and round lifecycle.
- `backend/internal/lobby/powerup_test.go` drives bomb placement and movement through the lobby manager, compares complete snapshots across four peers, and resumes a session after collection. The HTTP package's existing four-socket tests exercise the live transport.

Run from the repository root:

```sh
go mod tidy
go fmt ./...
go vet ./...
go test ./...
go test -race ./...
node --test tests/*.test.mjs
```

For the browser check, copy `tests/browser/m4-browser.html` temporarily to the frontend static root, serve that root locally, open the copied page in a foreground tab and wait for its result. Remove the temporary copy afterward. The fixture drives the production game screen with deterministic event and snapshot data to exercise all three HUD upgrades, pickup and destruction, stale-state protection, stable item node identity, and restoration from a full snapshot.

The foreground browser run sampled eight frame windows with four player HUDs, 14 remaining items, four bombs, 24 flame cells and 20 Hz snapshot delivery. The first window measured 53 FPS with a 33.2 ms p95 frame interval. The following seven windows measured 60 FPS with p95 intervals from 16.8 to 17.2 ms. No browser console errors were captured. These measurements cover a short renderer fixture on one machine. Sustained networked play on multiple devices, paint profiling, and the cause of the slower first window remain open for M5.

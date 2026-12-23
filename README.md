# Bomberman-DOM

A real-time multiplayer Bomberman-style game for 2–4 players. The Go server runs the game, and the browser draws it with plain DOM elements through our own Mini-Framework: no Canvas, no WebGL, no other frontend framework.

## Run it

You need Go 1.25 or newer. The frontend has no build step.

```sh
go run ./backend/cmd/server
```

Open http://localhost:8080. To play alone on one machine, open it in 2–4 tabs. Open fresh tabs rather than duplicating one.

| Variable       | Default    | Purpose                        |
| -------------- | ---------- | ------------------------------ |
| `PORT`         | `8080`     | HTTP and WebSocket port        |
| `FRONTEND_DIR` | `frontend` | Folder with the frontend files |

With Docker:

```sh
docker build -t bomberman-dom .
docker run -p 8000:8000 bomberman-dom
```

Then open http://localhost:8000.

## How to play

1. Choose a nickname and a character, then join the lobby. You can chat while you wait.
2. With 2 or 3 players, the game waits 20 seconds for more, then counts down 10 seconds. With 4 players, the 10-second countdown starts immediately.
3. Destroy blocks, collect power-ups and avoid the blasts. Everyone has 3 lives.
4. The last player standing wins. Matches last up to 2:30, and walls close in towards the end.
5. After a Free-for-All match, players have 20 seconds to vote for a rematch.

| Key                | Action                                      |
| ------------------ | ------------------------------------------- |
| WASD or arrow keys | Move                                        |
| Space              | Place a bomb                                |
| E                  | Detonate your oldest bomb (needs Detonator) |

You can change the keys in **Settings**, along with audio and the FPS counter.

## Game modes

The lobby leader chooses the mode, map and AI difficulty.

- **Free-for-All:** 2–4 players, last one standing wins.
- **Solo vs AI:** one player against Relay, the AI (Easy, Normal or Hard).
- **Co-Op vs AI:** 2–3 players team up against Relay.

There is also an interactive tutorial, plus three characters to unlock.

## Power-ups

A destroyed block has a 30% chance to drop one.

| Power-up   | Effect                             |
| ---------- | ---------------------------------- |
| Bomb Up    | Place one more bomb at a time      |
| Flame Up   | Longer explosions                  |
| Speed Up   | Move faster                        |
| Bomb Push  | Push bombs                         |
| Bomb Pass  | Walk through bombs                 |
| Block Pass | Walk through blocks, but not walls |
| Detonator  | Set off your oldest bomb early     |
| Extra Life | One more life, up to 5             |

## How it works

- **The server decides everything:** movement, collisions, bombs, damage and results. The browser only sends key presses.
- **Smooth movement:** your own character moves instantly and is corrected by the server. Other players are smoothed between server updates.
- **Reconnecting:** if you refresh or lose connection, you have 30 seconds to return to your place.
- **Performance:** drawing runs on `requestAnimationFrame`, reuses DOM elements and moves them with CSS transforms.

```text
backend/
  cmd/server/     Entry point
  internal/       Game rules, lobby, sessions, tutorial, WebSocket, HTTP
frontend/
  framework/      Our Mini-Framework
  src/            Screens, components, game logic, networking, audio
  css/, assets/   Styles, sprites, maps and sounds
tests/            Node tests, and Chrome tests in tests/browser/
docs/             Design and rules in detail
```

## Tests

```sh
go test ./...
node --test tests/*.test.mjs
```

Node.js is only needed for the frontend tests.

## Documentation

- [Project design](docs/project-design.md) and [system design](docs/system-design.md)
- [Lobby](docs/m1-lobby.md), [movement](docs/m2-gameplay.md) and [combat](docs/m3-combat.md)
- [Power-ups](docs/m4-powerups.md) and [advanced power-ups](docs/m6-advanced-powerups.md)
- [Solo and Co-Op](docs/m6-solo-coop-ai.md) and [rematches](docs/rematches.md)
- [Performance and polish](docs/m5-polish-optimization.md)

# Bomberman-DOM — Project Design

## 1. Project Overview

Bomberman-DOM is a real-time multiplayer browser game inspired by classic Bomberman. Between 2 and 4 players compete on a grid-based map, placing bombs, destroying blocks, collecting power-ups, and trying to become the last player standing.

The game features classic pixel-art graphics, multiple character skins, themed maps, a shared multiplayer lobby, and real-time chat.

Development will begin with the core functionality, followed by additional features and improvements.

## 2. Technology Stack

| Component | Technology |
|---|---|
| Frontend | HTML, CSS, JavaScript |
| Frontend Framework | Custom Mini-Framework |
| Backend | Go |
| WebSockets | Gorilla WebSocket |
| Game Rendering | DOM + requestAnimationFrame |
| Networking | JSON over WebSockets |
| Game State | Server-authoritative |
| Storage | In-memory (no database) |
| Hosting | Go serves frontend and backend on one port |

**Restrictions:** No Canvas, WebGL, or external frontend frameworks.

## 3. Visual Design

- **Theme:** Classic Bomberman-inspired pixel art.
- **Perspective:** Top-down 2D grid.
- **Characters:** Six unique selectable skins with different colors and appearances.
- **Maps:** Classic, Forest, and Desert.
- **Audio:** Background music and gameplay sound effects.
- **UI:** Retro arcade-inspired interface with pixel-art elements and animations.

All map themes share the same gameplay mechanics initially, with different visual appearances.

## 4. Game Screens

### Main Menu
- Pixel-art game logo and background.
- Start Game button.
- Controls instructions.
- Music and sound settings.

### Player Registration
- Enter a unique nickname.
- Select one of six available character skins.
- Selected skins become unavailable to other players.
- Players can change their nickname and skin while waiting.

### Multiplayer Lobby
- Supports 2–4 players.
- Displays players, skins, and player count.
- First player becomes the lobby leader.
- Leader selects the map theme.
- Leadership transfers to the next player if the leader leaves.
- Real-time text chat.
- Automatic matchmaking and countdown.

**Lobby layout:**
- Left: Players and skins.
- Center: Map selection and preview.
- Right: Chat.

### Gameplay
- Entire map visible on screen.
- Lives and power-ups displayed above the map.
- Chat positioned beside the game.
- Smooth player movement and bomb animations.

### Results Screen
- Displays winner and player standings.
- Players return to the lobby after the match.

## 5. Gameplay Mechanics

### Players
- 2–4 players per match.
- Each player starts with 3 lives.
- Players spawn in different map corners.
- Each spawn has safe escape paths.
- Players become spectators after losing all lives.
- Last surviving player wins.

### Controls
- WASD or arrow keys: Movement.
- Space: Place bomb.
- Keyboard-only gameplay.

### Movement
- Smooth movement between tiles.
- Server validates collisions with walls, blocks, and bombs.
- Players cannot walk through solid obstacles.

### Bombs
- Explode 2 seconds after placement.
- Explosions travel up, down, left, and right.
- Destroy destructible blocks.
- Damage players within explosion range.
- Indestructible walls block explosions.
- Explosions can trigger nearby bombs.

### Damage
- Each explosion hit removes one life.
- Players receive temporary invincibility after taking damage.
- Players with zero lives are eliminated and become spectators.

### Power-ups
Randomly appear after destroying blocks.

1. **Bombs:** Increase simultaneous bomb capacity.
2. **Flames:** Increase explosion range.
3. **Speed:** Increase movement speed.

### Maps
- Fixed map dimensions and indestructible wall positions.
- Destructible blocks generated randomly.
- Three selectable visual themes.
- Map generation and collision calculations controlled by Go.

## 6. Matchmaking & Lobby Rules

- First player starts a 20-second waiting period.
- If 4 players join before 20 seconds, a 10-second countdown begins immediately.
- If at least 2 players are present when 20 seconds expires, the 10-second countdown begins.
- If fewer than 2 players are present, the lobby continues waiting.
- Match begins when the 10-second countdown finishes.
- Countdown is cancelled if the player count drops below 2.
- No normal match time limit.

## 7. Multiplayer Architecture

### Go Backend Responsibilities
- Manage player connections and sessions.
- Handle lobby state and leader selection.
- Validate nickname and skin availability.
- Generate maps and manage match state.
- Process movement and collision detection.
- Manage bombs, explosions, damage, and power-ups.
- Determine winners and eliminations.
- Handle disconnects and reconnections.
- Broadcast game updates and chat messages.

### JavaScript Frontend Responsibilities
- Render game elements using the custom Mini-Framework.
- Display menus, lobby, chat, HUD, and results.
- Capture keyboard input.
- Send player actions through WebSockets.
- Receive and render game state updates.
- Smooth animations using requestAnimationFrame.
- Manage visual effects and audio.

### Synchronization
- Go is the authoritative source of game state.
- Server sends approximately 20 updates per second.
- Frontend uses interpolation for smooth rendering.
- Target rendering performance: 60 FPS.

## 8. WebSocket Communication

Communication uses JSON messages over a persistent WebSocket connection.

**Client → Server**
- `session.join` — Join with nickname and skin.
- `session.resume` — Reconnect using session token.
- `profile.update` — Update nickname or skin.
- `lobby.map_select` — Leader selects map theme.
- `chat.send` — Send chat message.
- `game.input` — Send movement input.
- `game.bomb` — Place a bomb.
- `client.ping` — Measure connection latency.

**Server → Client**
- `session.accepted` — Confirm player registration.
- `session.rejected` — Reject invalid registration.
- `lobby.state` — Update lobby information.
- `lobby.countdown` — Notify players of match countdown.
- `chat.message` — Broadcast chat messages.
- `game.started` — Start match and send map.
- `game.snapshot` — Send synchronized game state.
- `game.event` — Notify clients of explosions, damage, and pickups.
- `game.ended` — Announce winner and standings.
- `server.error` — Report invalid actions.
- `server.pong` — Return connection timing.

## 9. Reconnection & Disconnection

- Players have 30 seconds to reconnect.
- Reconnection uses a private session token.
- Player identity, skin, lives, and game state are preserved during this period.
- Disconnected players remain vulnerable during an active match.
- Players are eliminated if they do not reconnect within 30 seconds.
- Lobby leadership transfers when the leader permanently leaves.

## 10. Project Structure

```text
bomberman-dom/
├── backend/
│   ├── cmd/server/
│   └── internal/
│       ├── httpserver/
│       ├── ws/
│       ├── lobby/
│       ├── game/
│       └── session/
├── frontend/
│   ├── index.html
│   ├── assets/
│   │   ├── fonts/
│   │   ├── maps/
│   │   ├── sprites/
│   │   └── ui/
│   ├── css/
│   ├── framework/
│   └── src/
│       ├── main.js
│       ├── audio/
│       ├── components/
│       ├── game/
│       ├── net/
│       └── screens/
├── tests/
│   ├── browser/
│   └── fixtures/
├── docs/
├── go.mod
└── README.md
```

## 11. Development Roadmap

### M0 — Project Foundation
- Initialize Go backend and frontend.
- Integrate the custom Mini-Framework.
- Set up HTTP and WebSocket servers.

### M1 — Lobby & Chat
- Nickname registration.
- Exclusive skin selection.
- Player counter and lobby leader.
- Map theme selection.
- Real-time chat.
- Matchmaking and countdown.

### M2 — Map & Player Movement
- Generate game map.
- Add walls and destructible blocks.
- Implement player movement and collisions.
- Synchronize player positions.

### M3 — Bomb Combat
- Bomb placement and explosions.
- Block destruction.
- Player damage and lives.
- Elimination and winner detection.

### M4 — Power-ups
- Bomb capacity upgrades.
- Flame range upgrades.
- Speed upgrades.
- Random power-up drops.

### M5 — Polish & Optimization
- Character and explosion animations.
- Music and sound effects.
- Spectator mode.
- Reconnection handling.
- Multiplayer synchronization improvements.
- 60 FPS performance testing.

### M6 — Bonus Features
- AI bots and solo/co-op mode.
- Additional power-ups.
- Team mode (2v2).
- Power-up drops after death.
- Ghost mode after elimination.

## 12. Testing Requirements

Test using multiple browser tabs and private windows.

**Functional testing**
- Nickname registration and lobby counter.
- Exclusive skin selection.
- Leader transfer and map selection.
- Multiplayer chat.
- Matchmaking countdown.
- Player movement and collisions.
- Bomb explosions and damage.
- Three lives and eliminations.
- Power-up functionality.
- Spectator mode and winner detection.
- Reconnection within 30 seconds.

**Performance testing**
- Maintain approximately 60 FPS.
- Avoid frame drops.
- Use requestAnimationFrame correctly.
- Minimize unnecessary DOM updates.
- Minimize paint operations and excessive layers.
- Profile using browser developer tools.

**Backend testing**
- Validate all client actions.
- Prevent duplicate skin assignments.
- Test concurrent WebSocket connections.
- Test disconnects and invalid messages.
- Verify synchronized game state across players.

## 13. Initial Gameplay Configuration

The following are proposed starting values that may change during development and playtesting.

| Setting | Initial Value |
|---|---|
| Map dimensions | 15 × 13 tiles |
| Player speed | 3 tiles/second |
| Bomb timer | 2 seconds |
| Explosion duration | 400 ms |
| Initial explosion range | 2 tiles |
| Damage invincibility | 1.25 seconds |
| Power-up drop probability | 30% |
| Network updates | 20 per second |
| Reconnection period | 30 seconds |
| Rendering target | 60 FPS |

## 14. Future Improvements

Potential features after completing the main game:

- AI-controlled opponents.
- Solo and co-op gameplay.
- Additional map themes.
- Bomb Push, Bomb Pass, Block Pass, and Detonator.
- Extra-life power-up.
- 2v2 team battles.
- Ghost resurrection mechanics.
- Advanced visual effects and animations.

## 15. Project Goal

Build a polished, responsive, and synchronized multiplayer Bomberman game using a custom JavaScript Mini-Framework and a Go backend.

**Development priority:** Complete a stable, fully playable version that satisfies the mandatory requirements before implementing bonus features.

The final game should provide smooth 60 FPS gameplay, reliable real-time multiplayer, clear user interactions, and maintainable code architecture.

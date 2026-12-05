# Bomberman-DOM · System Design

> Visual map of how the app works. Names match the code.
> High-level poster: [system-design.svg](system-design.svg)

**Color key** (used in every diagram)

| Color | Responsibility |
|---|---|
| 🟦 Blue | Frontend screens & components (`frontend/src`) |
| 🟪 Purple | Mini-framework (`frontend/framework`) |
| 🟧 Orange | Network / WebSocket |
| 🟩 Green | Backend lobby & sessions (`backend/internal`) |
| 🟥 Red | Game engine & simulation (`internal/game`) |
| ⬜ Gray | Storage (browser only — **no database**) |

---

## 1. System Architecture

```mermaid
flowchart LR
  classDef fe fill:#1e3a5f,stroke:#5aa9ff,color:#e8f1ff
  classDef fw fill:#3b2560,stroke:#b48cff,color:#f3ebff
  classDef net fill:#5a3410,stroke:#ffa94d,color:#fff3e6
  classDef be fill:#16432b,stroke:#51cf66,color:#eaffef
  classDef eng fill:#5c1a1a,stroke:#ff6b6b,color:#ffecec
  classDef store fill:#2b2f36,stroke:#9aa4b2,color:#eef1f5

  subgraph Browser["🌐 Browser"]
    direction TB
    subgraph FW["frontend/framework"]
      FWX["element() · state()<br/>events · createRouter"]:::fw
    end
    subgraph UI["frontend/src"]
      MAIN["main.js<br/>message router"]:::fe
      MP["screens/multiplayer.js<br/>screen switcher"]:::fe
      LAND["landing.js"]:::fe
      GAME["game.js<br/>rAF render loop"]:::fe
      RES["results.js"]:::fe
      COMP["components/<br/>profile · chat · characters<br/>game-settings · fps-counter<br/>powerup-notifications"]:::fe
      subgraph GM["src/game"]
        KB["keyboard.js"]:::fe
        PRED["prediction.js"]:::fe
        INT["interpolation.js<br/>80 ms delay"]:::fe
        MOV["movement.js"]:::fe
        CMB["combat.js<br/>bombs · flames · items"]:::fe
        PREF["preferences.js"]:::fe
      end
      AUD["audio/audio.js"]:::fe
      WSC["net/websocket.js<br/>createSocketClient"]:::net
    end
    STORE[("sessionStorage: token<br/>localStorage: profile,<br/>prefs, audio")]:::store
  end

  subgraph Server["🖥️ Go server · backend/"]
    direction TB
    HTTP["httpserver/server.go<br/>GET / static · GET /ws"]:::be
    WSH["ws/handler.go<br/>ServeHTTP read loop · peer.writeLoop<br/>ticker 50 ms"]:::net
    LOB["lobby.Manager<br/>Handle · Tick · advance<br/>mode.go · rematch.go"]:::be
    SES["session<br/>Token · ID · GracePeriod 30s"]:::be
    subgraph ENG["internal/game · Game"]
      ADV["Advance → step 20 Hz"]:::eng
      PHY["motion · collision"]:::eng
      BMB["bomb · blast · explosion"]:::eng
      DMG["damage · respawn · results"]:::eng
      PUP["powerup · abilities"]:::eng
      AI["ai · ai_path"]:::eng
    end
  end

  MAIN --> MP --> LAND & GAME & RES & COMP
  GAME --> KB & PRED & INT & CMB
  PRED --> MOV
  MAIN --> AUD
  UI -. builds DOM with .-> FWX
  MAIN <--> WSC
  MAIN <--> STORE
  WSC <== "JSON {type, payload}" ==> WSH
  HTTP --> WSH
  WSH -- "Handle(event)" --> LOB
  WSH -- "Tick(now)" --> LOB
  LOB --> SES
  LOB -- "Input · PlaceBomb · Detonate" --> ADV
  ADV --> PHY & BMB & DMG & PUP & AI
  LOB -- "peer.Send" --> WSH
```

- **One process, one lobby.** `lobby.Manager` holds everything in memory behind one mutex.
- **Server authoritative.** Clients send intents; only `internal/game` changes positions, lives, bombs.

---

## 2. Communication Flow (players ⇄ server)

```mermaid
sequenceDiagram
  autonumber
  participant A as 🟦 Player A<br/>(main.js)
  participant B as 🟦 Player B<br/>(main.js)
  participant W as 🟧 ws/handler
  participant L as 🟩 lobby.Manager
  participant G as 🟥 game.Game

  A->>W: open GET /ws
  A->>W: lobby.watch
  W->>L: Handle("lobby.watch")
  L-->>A: lobby.state
  A->>W: session.join {nickname, skinId}
  W->>L: Handle("session.join")
  L-->>A: session.accepted {playerId, token}
  L-->>A: chat.history
  L-->>A: lobby.state
  L-->>B: lobby.state
  B->>W: chat.send {text}
  L-->>A: chat.message
  L-->>B: chat.message
  Note over L: Tick every 50 ms → advance()<br/>waiting → countdown → start
  L->>G: game.New / NewAIMatch
  L-->>A: game.started
  L-->>B: game.started
  A->>W: game.input / game.bomb
  W->>L: Handle → handleInput / handleCombat
  L->>G: Input · PlaceBomb
  loop every Tick
    L->>G: Advance(now)
    L-->>A: game.event × n · game.snapshot
    L-->>B: game.event × n · game.snapshot
  end
  Note over A,B: screen.gameEvent / gameSnapshot<br/>→ DOM update in rAF
```

**Keep-alive:** `client.ping` → `server.pong` (handled in `ws/handler.go`, never reaches the lobby).
**Rejections:** `server.error {code}` or `session.rejected {code}`.

---

## 3. Game Lifecycle

```mermaid
stateDiagram-v2
  direction LR
  classDef lobby fill:#16432b,stroke:#51cf66,color:#eaffef
  classDef play fill:#5c1a1a,stroke:#ff6b6b,color:#ffecec
  classDef res fill:#1e3a5f,stroke:#5aa9ff,color:#e8f1ff

  [*] --> Lobby: session.join
  Lobby --> Waiting: ≥2 players (ffa/coop)
  Waiting --> Countdown: 20 s WaitPeriod ends<br/>or lobby full (4 ffa / 3 coop)
  Lobby --> Countdown: solo · lobby.start_solo
  Countdown --> Waiting: roster invalid
  Countdown --> Gameplay: 10 s CountdownPeriod
  Gameplay --> Results: ResolveResult()<br/>≤1 side left
  Results --> Rematch: ffa · ≥2 voted<br/>game.rematch_vote
  Results --> Lobby: solo/coop · all<br/>game.return_to_lobby
  Results --> Exit: under 2 voters<br/>session.left rematch_not_joined
  Rematch --> Countdown: finishRematch()
  Exit --> [*]

  class Lobby,Waiting,Countdown lobby
  class Gameplay play
  class Results,Rematch,Exit res
```

| `lobby.state.status` | Meaning |
|---|---|
| `waiting` | no countdown yet |
| `countdown` | `countdownDeadline` set |
| `started` | `match` exists |
| `ended` | `game.Result()` set · 20 s `RematchPeriod` (ffa) |

---

## 4. Gameplay Communication

### 4.1 Movement & synchronization

```mermaid
sequenceDiagram
  autonumber
  participant K as 🟦 keyboard.js
  participant P as 🟦 prediction.js
  participant S as 🟦 game.js (rAF)
  participant L as 🟩 lobby
  participant G as 🟥 game.Game
  participant R as 🟦 other clients<br/>interpolation.js

  K->>S: input {sequence, direction, moving}
  S->>L: game.input {+matchId, lives, lifeSequence}
  S->>P: prediction.input() — move now
  L->>G: CurrentLife() ✓ → Input() → pending queue
  loop each 50 ms step
    G->>G: step() → moveInterval() 10 ms slices<br/>sweep collision · 3 tiles/s base
  end
  L-->>S: game.snapshot {processedSequence, x, y, stateSequence}
  S->>P: accept() — reconcile, replay newer inputs
  L-->>R: game.snapshot
  R->>R: timeline.push() → sample(now − 80 ms)
  Note over S: draw(): translate3d on reused actor nodes
```

### 4.2 Bomb placement & explosion

```mermaid
sequenceDiagram
  autonumber
  participant C as 🟦 game.js / combat.js
  participant L as 🟩 lobby.handleCombat
  participant G as 🟥 game.Game
  participant All as 🟦 all clients

  C->>L: game.bomb {matchId, lives, lifeSequence}
  L->>G: PlaceBomb(id)
  alt rejected
    G-->>L: code, message
    L-->>C: server.error bomb_capacity / bomb_tile_occupied …<br/>(silently ignored)
  else placed
    G->>G: emit bomb.placed
    L-->>All: game.event bomb.placed + game.snapshot (publishGame now)
  end
  Note over G: Fuse 2 s (or game.detonate → bomb.detonated)
  G->>G: resolveExplosions(): blastReach · chain via burning()
  G->>G: emit bomb.exploded · block.destroyed · powerup.spawned
  L-->>All: game.event × n → game.snapshot
  All->>All: combat.event(): flames 400 ms, debris, sound
```

### 4.3 Damage, death & respawn

```mermaid
sequenceDiagram
  autonumber
  participant G as 🟥 Game.Advance
  participant L as 🟩 lobby
  participant All as 🟦 clients

  G->>G: damagePlayers(): flame ∩ player · not invincible
  G->>G: Lives−− · LifeSequence++ · invincible 1.25 s
  G->>G: emit player.damaged
  alt Lives > 0
    G->>G: Respawning = true → tryRespawn()<br/>nearest safe tile to home (no wall/bomb/flame)
  else Lives == 0
    G->>G: eliminate() → emit player.eliminated<br/>killer Stats.Eliminations++
  end
  L-->>All: game.event + game.snapshot
  All->>All: lifeSequence changed → reset keys,<br/>clear prediction history, snap actor
  Note over All: Stale inputs carry old lifeSequence → CurrentLife() drops them
```

### 4.4 Power-up collection

```mermaid
sequenceDiagram
  autonumber
  participant G as 🟥 Game
  participant L as 🟩 lobby
  participant Me as 🟦 collector client
  participant Oth as 🟦 other clients

  G->>G: block destroyed → reveal() → weighted drop
  G->>G: emit powerup.spawned
  G->>G: collectItems(): player tile == item tile
  G->>G: apply bomb · flame · speed · bomb-push<br/>bomb-pass · block-pass · detonator · extra-life
  G->>G: emit powerup.collected (+ player.life_added)
  L-->>Me: game.event → combat.event · sound<br/>powerupNotifications.add()
  L-->>Oth: game.event → item removed
  L-->>Me: game.snapshot → HUD upgrades · speed for prediction
  Note over G: Flame on item → powerup.destroyed
```

### 4.5 Match completion

```mermaid
sequenceDiagram
  autonumber
  participant G as 🟥 Game
  participant L as 🟩 lobby
  participant All as 🟦 clients (results.js)

  G->>G: ResolveResult(): activeCount ≤ 1<br/>(AI modes: humans or AI out)
  G->>G: Result {winnerId | winningSide, draw, standings}
  L-->>All: game.event … → game.snapshot → game.ended
  L-->>All: lobby.state {status: ended, rematchDeadline}
  All->>L: game.rematch_vote {playAgain} (ffa)<br/>game.return_to_lobby (solo/coop)
  L-->>All: lobby.state {returnedPlayerIds}
  alt all voted · deadline passed · under 2 players
    L->>L: finishRematch(): keep voters, remove others
    L-->>All: session.left (non-voters)
    L-->>All: lobby.state → countdown → game.started
  end
```

---

## 5. Project Structure

```mermaid
flowchart LR
  classDef fe fill:#1e3a5f,stroke:#5aa9ff,color:#e8f1ff
  classDef fw fill:#3b2560,stroke:#b48cff,color:#f3ebff
  classDef net fill:#5a3410,stroke:#ffa94d,color:#fff3e6
  classDef be fill:#16432b,stroke:#51cf66,color:#eaffef
  classDef eng fill:#5c1a1a,stroke:#ff6b6b,color:#ffecec
  classDef store fill:#2b2f36,stroke:#9aa4b2,color:#eef1f5

  ROOT["bomberman-dom/"]:::store

  ROOT --> BE["backend/"]:::be
  BE --> CMD["cmd/server/main.go<br/>start · shutdown"]:::be
  BE --> HS["internal/httpserver<br/>routes / and /ws"]:::be
  BE --> WS["internal/ws<br/>socket peers · 50 ms ticker"]:::net
  BE --> LB["internal/lobby<br/>lobby.go · mode.go · rematch.go"]:::be
  BE --> SS["internal/session<br/>tokens · 30 s grace"]:::be
  BE --> GE["internal/game"]:::eng
  GE --> G1["game.go · movement.go · motion.go<br/>collision.go · map.go · player.go"]:::eng
  GE --> G2["bomb.go · blast.go · explosion.go<br/>abilities.go"]:::eng
  GE --> G3["damage.go · respawn.go · results.go"]:::eng
  GE --> G4["powerup.go · ai.go · ai_path.go"]:::eng

  ROOT --> FE["frontend/"]:::fe
  FE --> IDX["index.html · css/<br/>main · game · combat"]:::fe
  FE --> AS["assets/<br/>sprites · maps · ui · fonts"]:::store
  FE --> FWK["framework/<br/>dom · state · events · router"]:::fw
  FE --> SRC["src/main.js"]:::fe
  SRC --> SCR["screens/<br/>landing · multiplayer · game · results"]:::fe
  SRC --> CMP["components/<br/>profile · chat · characters<br/>game-settings · fps-counter<br/>powerup-notifications"]:::fe
  SRC --> GMD["game/<br/>keyboard · prediction · interpolation<br/>movement · combat · preferences · frame-meter"]:::fe
  SRC --> NET["net/websocket.js"]:::net
  SRC --> AU["audio/audio.js"]:::fe

  ROOT --> TS["tests/<br/>*.test.mjs · browser/ · fixtures/movement.json"]:::store
  ROOT --> DC["docs/"]:::store
```

**Shared contract:** `tests/fixtures/movement.json` is run by both Go (`motion_fixture_test.go`) and Node (`movement.test.mjs`) so prediction matches the server.

---

## Event Reference

| Client → Server | Server → Client |
|---|---|
| `lobby.watch` | `lobby.state` · `lobby.countdown` |
| `session.join` · `session.resume` · `session.leave` | `session.accepted` · `session.rejected` · `session.left` |
| `profile.update` | `chat.history` · `chat.message` |
| `lobby.map_select` · `lobby.mode_select` · `lobby.start_solo` | `game.started` · `game.snapshot` · `game.ended` |
| `chat.send` | `game.event` → `bomb.placed` · `bomb.pushed` · `bomb.detonated` · `bomb.exploded` · `block.destroyed` · `powerup.spawned` · `powerup.collected` · `powerup.destroyed` · `player.damaged` · `player.life_added` · `player.eliminated` |
| `game.input` · `game.bomb` · `game.detonate` | `server.error` |
| `game.rematch_vote` · `game.return_to_lobby` | `server.pong` |
| `client.ping` | |

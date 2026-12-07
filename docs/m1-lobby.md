# M1 — Multiplayer lobby and chat

This documents the M1 baseline. M2 extends `game.started`, replaces its placeholder with a real arena, and runs the shared clock at 50 ms; see [M2 gameplay](m2-gameplay.md) for the current game lifecycle and protocol. Lobby/session/chat rules below remain in use.

M1 extends the existing Go HTTP/Gorilla WebSocket foundation. There is one shared lobby, no rooms, database, frontend build, or gameplay simulation. Six original SVG characters and three decorative SVG landscapes are illustrations, not generated game maps.

## Shared state and timing

`lobby.Manager` owns registration order, private credentials, skin reservations, chat history, selected map, deadlines, and the frozen match. One mutex makes validation and mutations atomic, including concurrent join attempts. The first member is the leader; removing a member preserves registration order. Disconnected members remain in that order until expiry.

The first registration establishes a 20-second waiting deadline. Four **connected** players start a 10-second countdown immediately. Otherwise at least two connected players start a countdown when the waiting deadline passes. A lone player waits indefinitely after that deadline; the next connection/join that brings the connected count to two starts a fresh 10-second countdown. Disconnects below two cancel the countdown. The original waiting deadline is retained: if it already passed, reaching two connected players restarts a full countdown immediately; otherwise the normal wait/four-player rule applies.

The transport calls `Tick` every 100 ms, and commands also advance deadlines under the same lock. A tick never starts a match before its deadline. Clients receive deadlines and server timestamps and interpolate the displayed seconds only; only `game.started`/`lobby.state` can transition a screen.

At the transition, the server copies the selected map and reserved roster, including disconnected players still within their grace period. That match snapshot never changes. Profile/map changes and new registrations are rejected after the transition. Existing sessions may resume. Leaving/expiration changes the live membership, but not the frozen match. Once all members permanently leave, the lobby resets to Classic with a fresh waiting period for the next first registration.

## Sessions and transport

`session` generates server identities and cryptographically random 256-bit tokens and defines the 30-second grace period. Tokens are only sent to the owning socket in `session.accepted`; they never appear in lobby state, chat, match rosters, URLs, or logs. The browser stores its token in sessionStorage, with an in-memory fallback if storage is denied. Refresh and manual reconnect send `session.resume`. A valid token replaces the previous socket atomically. Late disconnects/messages from the replaced socket cannot modify the resumed identity.

A disconnect reserves nickname, skin, position, and capacity for 30 seconds. The leader remains leader during this window. Expiration or explicit leave releases reservations and transfers leadership to the earliest remaining member. Unknown/expired tokens receive `invalid_session` and the browser returns to registration. Server restarts clear every in-memory session.

`ws.Handler` retains the M0 endpoint, envelope validation, message limit, same-host origin policy, and ping/pong response. Each connection now has one reader, one writer, and a bounded queue of 128 outgoing messages. Lobby events enqueue in order without waiting on network writes; queue overflow disconnects a slow consumer. Control-frame heartbeats detect silent connection loss. Shutdown drains sockets and stops the lobby clock.

## Protocol

All messages use `{ "type": "event.name", "payload": {} }`. Times are Unix milliseconds; inactive deadlines are `0`. Fields not used by an action have no authority (in particular, clients cannot assign chat identities or timestamps).

| Client event | Payload | Result |
| --- | --- | --- |
| `client.ping` | `{}` | Unchanged M0 `server.pong` with `{}` |
| `lobby.watch` | `{}` | Subscribe to public availability before registration; initial `lobby.state` |
| `session.join` | `{nickname, skinId}` | Reserve a slot/skin; private acceptance, history, public state |
| `session.resume` | `{token}` | Resume same identity; replace previous connection, replay history/state/match |
| `session.leave` | `{}` | Permanently release your reservation immediately |
| `profile.update` | `{nickname, skinId}` | Atomically replace both profile fields before the match |
| `lobby.map_select` | `{mapId}` | Leader-only theme update |
| `chat.send` | `{text}` | Validate and broadcast a server-attributed chat message |

`lobby.watch` and `session.leave` are small M1 additions to support pre-registration availability and an explicit immediate departure. M0 clients that only ping receive no unsolicited lobby messages.

| Server event | Payload |
| --- | --- |
| `session.accepted` | `{playerId, token}` — private to the owning connection |
| `session.rejected` | `{code, message}` — registration or resume rejected |
| `session.left` | `{left: true}` — private leave acknowledgement |
| `lobby.state` | `{players, playerCount, connectedCount, leaderId, mapId, status, waitingDeadline, countdownDeadline, serverTime, match?}` |
| `lobby.countdown` | `{status, deadline, waitingDeadline, serverTime}` — includes cancellation (`deadline: 0`) |
| `chat.message` | `{id, playerId, nickname, text, timestamp}` |
| `chat.history` | `{messages: [...]}` — oldest to newest, private to joining/resuming player |
| `game.started` | `{id, mapId, players, startedAt}` — immutable match snapshot |
| `server.error` | `{code, message}` — rejected action or malformed message |
| `server.pong` | `{}` |

Public player records contain `{id, nickname, skinId, connected}`. `playerCount` includes reserved disconnected slots; `connectedCount` controls matchmaking. Status is `waiting`, `countdown`, or `started`. Skin IDs: `red`, `blue`, `green`, `yellow`, `purple`, `pink`. Map IDs: `starlight`, `frost`, `candy`.

Nicknames are trimmed, 2–16 Unicode code points, compared case-insensitively with Go `strings.EqualFold`, and reject control characters. Skin and nickname conflicts include disconnected reservations. Maximum capacity is four. Chat trims whitespace, accepts 1–300 Unicode code points, allows one accepted message per player per 750 ms, and keeps the latest 50 messages. Renaming does not reset the rate limit or rewrite historical messages. Only registered players receive chat; observers receive public lobby state.

Error codes include `invalid_json`, `invalid_message`, `invalid_payload`, `unsupported_type`, `invalid_nickname`, `nickname_taken`, `invalid_skin`, `skin_taken`, `lobby_full`, `already_joined`, `invalid_session`, `not_registered`, `not_leader`, `invalid_map`, `invalid_chat`, `rate_limited`, and `match_started`. Rejected actions leave valid prior state intact. Oversized frames close only their connection with code 1009.

## Frontend integration

The unchanged framework's public `element`, `state`, and `bindText` APIs render the application, handle forms/buttons, and update connection, error, and countdown text. Registration, lobby, and placeholder roots are built once and toggled using builder attributes. Player rows only rebuild when their data changes; inputs and drafts survive unrelated state updates. Messages append incrementally and are limited to 50 visible entries. All nickname/chat text goes through `.text()`, never HTML parsing.

The only native content lookup is the existing mount point. Form values are read through the input's node; scrolling uses native geometry and `scrollTop` because the Mini-Framework has no scrolling API. New chat auto-scrolls when the reader is near the bottom or has sent the message; incoming messages do not pull a reader away from older content.

M1 intentionally has no automatic reconnect loop, account authentication, persistent storage, match reset button, or gameplay. After a dropped connection use **Reconnect** (within 30 seconds) or refresh. Duplicating an already registered tab can copy its sessionStorage and therefore take over the same session; open a fresh tab for a separate player.

# Rematch voting and exit

The post-match voting window lasts 20 seconds from the authoritative result's `endedAt`. Go owns the deadline, votes, selected roster and transition. Clients display the remaining seconds using `serverTime` and the existing UI clock.

**Play Again** sends `game.rematch_vote` with `{matchId, playAgain: true}`. Clicking the selected button sends `playAgain: false`. Repeated identical votes are idempotent. The public `lobby.state` includes `rematchDeadline` and the voter IDs in the existing `returnedPlayerIds` field. The previous `game.return_to_lobby` command remains accepted as a yes vote for compatibility.

All remaining members voting yes, with at least two connected members, resolves voting early. Otherwise Go waits until the deadline and selects connected voters. Two or more selected players enter the existing 10-second countdown. Registration stays closed during this rematch countdown so its roster contains only voters. With fewer than two selected players, everyone returns to the nickname and skin form.

**Exit** uses the existing session leave command. It immediately clears the local session identity, removes the server reservation and vote, and returns to the home form. The browser remembers accepted nickname and skin choices in `bomberman.profile`. Controls, audio and FPS preferences keep their existing storage keys. The form stays editable while a rematch is reserved. Joining opens when the shared lobby becomes available.

A disconnect clears the player's vote. The session may reconnect within its normal reservation window and vote again before the result deadline. That deadline never extends for disconnected sessions. Members excluded when voting resolves lose their session reservation, and connected members receive `session.left`. Disconnects during the subsequent start countdown retain the existing session grace and countdown cancellation behavior. If an exit or expiration leaves fewer than two reserved rematch participants, the remaining participant returns home.

Each rematch calls the existing game constructor with a new match ID and random map seed. The selected theme carries over. Lives, upgrades, entities, movement, statistics and simulation sequence numbers reset. The frontend clears the old game on the return to countdown, and resets prediction and interpolation when the new match starts. Events and snapshots retain their match IDs, and old-match input and voting commands are rejected.

The results timer is text-only and reuses the existing 250 ms lobby clock. Votes and transitions broadcast only when state changes. Global settings and the single FPS measurement loop stay mounted through results, rematch countdown and exit.

Configurable durations live in `backend/internal/lobby/lobby.go` as `RematchPeriod` (20 seconds) and `CountdownPeriod` (10 seconds). Match balancing values retain the game package defaults.

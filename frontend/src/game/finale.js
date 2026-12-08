// How long the arena stays up after the deciding hit, before results. Keep in
// step with FinalePeriod in backend/internal/lobby/lobby.go, which starts the
// 20 s rematch vote after it.
export const finaleMs = 2200;
// A tab that was hidden when the match ended plays the finale once it is
// shown, as long as the result is still this recent.
export const revealWindowMs = 10000;

// Milliseconds the finale should still run for a result that is `age` ms old.
// `seenLive` is true when the page was visible as the result arrived; a
// result older than the finale (a refresh) then skips it.
export function finaleDelay(age, seenLive) {
  age = Math.max(0, age);
  if (seenLive) return Math.max(0, finaleMs - age);
  return age < revealWindowMs ? finaleMs : 0;
}

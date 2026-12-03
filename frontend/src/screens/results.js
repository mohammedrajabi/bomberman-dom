import { element, state } from "../../framework/index.js";
import { character } from "../components/characters.js";

export function resultsScreen(send, onExit) {
  const outcome = element("h1");
  const winner = element("div").class("result-winner");
  const standings = element("tbody");
  const note = element("p").class("rematch-votes").attr("role", "status");
  let matchId;
  let voted = false;
  let deadline = 0;
  let online = false;
  const timeText = state("Waiting for server…");
  const timer = element("p")
    .class("rematch-countdown")
    .attr("role", "timer")
    .attr("aria-label", "Rematch voting countdown")
    .bindText(timeText);
  const button = element("button")
    .attr("type", "button")
    .text("Play Again")
    .on("click", () =>
      send("game.rematch_vote", { matchId, playAgain: !voted }),
    );
  const exit = element("button")
    .attr("type", "button")
    .class("secondary")
    .text("Exit")
    .on("click", onExit);
  const sidebar = element("aside");
  const headers = [
    "Rank",
    "Player",
    "Lives",
    "Eliminations",
    "Blocks",
    "Bombs",
  ];
  const table = element("table")
    .class("standings")
    .children(
      element("thead").child(
        element("tr").children(
          ...headers.map((label) =>
            element("th").attr("scope", "col").text(label),
          ),
        ),
      ),
      standings,
    );
  const root = element("section")
    .class("results-layout")
    .attr("hidden", true)
    .children(
      element("section")
        .class("panel results-panel")
        .children(
          element("p").class("eyebrow").text("MATCH COMPLETE"),
          outcome,
          winner,
          note,
          timer,
          element("div").class("result-actions").children(button, exit),
          element("p")
            .class("muted")
            .text(
              "Select Play Again to vote. Select it again to cancel. At least two players are needed.",
            ),
          element("div").class("standings-scroll").child(table),
        ),
      sidebar,
    );

  return {
    root,
    sidebar,
    refreshTime(now) {
      const remaining = deadline
        ? Math.max(0, Math.ceil((deadline - now) / 1000))
        : 0;
      timeText.set(
        remaining
          ? `NEXT ROUND DECISION IN ${remaining}s`
          : "Waiting for server…",
      );
      button.attr("disabled", !online || !remaining);
    },
    update(result, selfId, returned, total, connected, voteDeadline) {
      if (!result) return;
      if (matchId !== result.matchId) {
        matchId = result.matchId;
        const label = result.draw
          ? "draw"
          : result.winnerId === selfId
            ? "victory"
            : "defeat";
        root.attr("data-outcome", label);
        outcome.text(label.toUpperCase());
        winner.clear();
        standings.clear();
        const champion = result.standings.find(
          (player) => player.id === result.winnerId,
        );
        if (champion) {
          winner.children(
            character(champion.skinId),
            element("p").text(`${champion.nickname} wins!`),
          );
        } else {
          winner.child(element("p").text("No active players remain."));
        }
        for (const player of result.standings) {
          standings.child(
            element("tr")
              .attr("data-self", player.id === selfId)
              .attr("data-winner", player.id === result.winnerId)
              .children(
                element("td").text(player.rank),
                element("td").text(
                  `${player.nickname}${player.id === selfId ? " (you)" : ""}`,
                ),
                element("td").text(player.lives),
                element("td").text(player.stats.eliminations),
                element("td").text(player.stats.blocksDestroyed),
                element("td").text(player.stats.bombsPlaced),
              ),
          );
        }
      }
      online = connected;
      deadline = voteDeadline;
      voted = returned.includes(selfId);
      button
        .attr("aria-pressed", voted)
        .text(voted ? "✓ Play Again" : "Play Again");
      note.text(`${returned.length} / ${total} players voted to play again`);
    },
  };
}

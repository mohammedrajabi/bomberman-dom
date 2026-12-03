import { element } from "../../framework/index.js";
import { character } from "../components/characters.js";

export function resultsScreen(send) {
  const outcome = element("h1");
  const winner = element("div").class("result-winner");
  const standings = element("tbody");
  const note = element("p").class("muted").attr("role", "status");
  let matchId;
  const button = element("button")
    .attr("type", "button")
    .text("Return to lobby")
    .on("click", () => send("game.return_to_lobby", { matchId }));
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
          element("div").class("standings-scroll").child(table),
          note,
          button,
        ),
      sidebar,
    );

  return {
    root,
    sidebar,
    update(result, selfId, returned, total, online) {
      if (!result) return;
      if (matchId !== result.matchId) {
        matchId = result.matchId;
        const label = result.draw ? "draw" : result.winnerId === selfId ? "victory" : "defeat";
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
              .attr("data-winner",player.id === result.winnerId)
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
      const ready = returned.includes(selfId);
      button
        .attr("disabled", !online || ready)
        .text(ready ? "Ready for lobby" : "Return to lobby");
      note.text(
        `${returned.length} / ${total} players ready. The lobby restarts when everyone returns. Disconnected sessions have 30 seconds to reconnect or expire.`,
      );
    },
  };
}

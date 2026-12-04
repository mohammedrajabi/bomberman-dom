import { element, state } from "../../framework/index.js";
import { character } from "../components/characters.js";

export function resultsScreen(send, onExit) {
  const outcome = element("h1");
  const winner = element("div").class("result-winner");
  const lineup = element("div")
    .class("results-lineup")
    .attr("role", "list")
    .attr("aria-label", "Players in the rematch lobby");
  const lineupPlayers = new Map();
  const standings = element("tbody");
  const note = element("p").class("rematch-votes").attr("role", "status");
  let matchId;
  let cooperative = false;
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
      cooperative ? send("game.return_to_lobby", {matchId}) : send("game.rematch_vote", { matchId, playAgain: !voted }),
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
  const voteHelp = element("p").class("muted").text("Select Play Again to vote. Select it again to cancel. At least two players are needed.");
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
          lineup,
          note,
          timer,
          element("div").class("result-actions").children(button, exit),
          voteHelp,
          element("div").class("standings-scroll").child(table),
        ),
      sidebar,
    );

  return {
    root,
    sidebar,
    refreshTime(now) {
      if (cooperative) return;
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
    update(
      result,
      selfId,
      returned,
      total,
      connected,
      voteDeadline,
      players = result?.standings ?? [],
    ) {
      if (!result) return;
      if (matchId !== result.matchId) {
        matchId = result.matchId;
        cooperative = result.mode==="solo" || result.mode==="coop";
        for (const component of [timer, lineup, voteHelp]) component.attr("hidden", cooperative);
        const label = result.draw
          ? "draw"
          : (result.winningSide === "humans" || result.winnerId === selfId)
            ? "victory"
            : "defeat";
        root.attr("data-outcome", label);
        outcome.text(label.toUpperCase());
        winner.clear();
        lineup.clear();
        lineupPlayers.clear();
        standings.clear();
        const champion = result.standings.find(
          (player) => player.id === result.winnerId,
        );
        if (cooperative) {
          const side = result.draw ? "Draw" : result.winningSide==="humans" ? "Human team wins" : "AI wins";
          winner.child(element("p").text(`${result.mode==="solo" ? "Solo" : "Co-Op"} · ${result.difficulty} · ${side}`));
        } else if (champion) {
          winner.children(element("p").text(`${champion.nickname} wins!`));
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
      if (cooperative) {
        const ready = returned.includes(selfId);
        button.text(ready ? "Ready for lobby" : "Return to Lobby").attr("disabled", !connected || ready);
        note.text(`${returned.length} / ${total} humans ready to return`);
        return;
      }
      const present = new Set(players.map((player) => player.id));
      for (const [id, entry] of lineupPlayers) {
        if (!present.has(id)) {
          entry.card.remove();
          lineupPlayers.delete(id);
        }
      }
      for (const player of players) {
        let entry = lineupPlayers.get(player.id);
        if (!entry) {
          const avatar = element("div")
            .class("lineup-avatar")
            .child(character(player.skinId));
          if (player.id === result.winnerId)
            avatar.child(
              element("span")
                .class("lineup-crown")
                .attr("role", "img")
                .attr("aria-label", "Match winner")
                .text("♛"),
            );
          const name = element("div")
            .class("lineup-name")
            .child(
              element("strong")
                .attr("title", player.nickname)
                .text(player.nickname),
            );
          if (player.id === selfId)
            name.child(element("span").class("lineup-you").text("You"));
          const status = element("span").class("lineup-status");
          const card = element("article")
            .class("lineup-player")
            .attr("role", "listitem")
            .attr("data-player-id", player.id)
            .attr("data-self", player.id === selfId)
            .children(avatar, name, status);
          entry = { card, status };
          lineupPlayers.set(player.id, entry);
          lineup.child(card);
        }
        const ready = returned.includes(player.id);
        if (entry.ready !== ready) {
          entry.card.attr("data-ready", ready);
          entry.status.text(ready ? "✓ Ready" : "Not Ready");
          entry.ready = ready;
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

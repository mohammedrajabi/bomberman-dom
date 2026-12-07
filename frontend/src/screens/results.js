import { element, state } from "../../framework/index.js";
import { character } from "../components/characters.js";

const ordinal = (n) => n + (n % 10 === 1 && n % 100 !== 11 ? "st" : n % 10 === 2 && n % 100 !== 12 ? "nd" : n % 10 === 3 && n % 100 !== 13 ? "rd" : "th");
const count = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;

// Headline copy for the viewer: eyebrow, title and a personal summary line.
function headline(result, label, me, cooperative) {
  const champion = result.standings.find((player) => player.id === result.winnerId);
  const mode = `${result.mode === "solo" ? "SOLO" : "CO-OP"} · ${String(result.difficulty ?? "").toUpperCase()}`;
  const timeUp = result.reason === "time";
  const eyebrow = cooperative ? (timeUp ? `TIME UP · ${mode}` : mode)
    : timeUp ? "TIME UP"
    : label === "victory" ? "LAST ONE STANDING"
      : label === "draw" ? "NO SURVIVORS"
        : champion ? `${champion.nickname} WINS` : "MATCH COMPLETE";
  const title = label === "draw" ? "Draw!"
    : result.mode === "coop" ? (label === "victory" ? "Team wins!" : "AI wins")
      : label === "victory" ? "You win!" : "You lose";
  const knockouts = me ? count(me.stats.eliminations, "knockout") : "";
  const summary = !me ? (champion ? `${champion.nickname} wins!` : "No active players remain.")
    : timeUp && label === "draw" ? `Time ran out with no clear winner · ${knockouts}`
    : timeUp && label === "victory" && !cooperative ? `Most lives when time ran out · ${knockouts}`
    : timeUp && cooperative ? `${label === "victory" ? "More" : "Fewer"} lives than the AI when time ran out · ${knockouts}`
    : label === "draw" ? `The last players fell together · ${knockouts}`
      : cooperative ? `${knockouts} · ${count(me.stats.blocksDestroyed, "block")} destroyed`
        : label === "victory" ? `Finished with ${me.lives} ${me.lives === 1 ? "life" : "lives"} and ${knockouts}`
          : `You placed ${ordinal(me.rank)} of ${result.standings.length} · ${knockouts}`;
  return { eyebrow, title, summary };
}

// Top three standings on podium blocks, arranged 2-1-3; ties share a height.
function podiumSpots(result, selfId) {
  const top = result.standings.slice(0, 3);
  const order = [top[1], top[0], top[2]].filter(Boolean);
  return order.map((player) => {
    const spot = element("div")
      .class("podium-spot")
      .attr("role", "listitem")
      .attr("data-rank", Math.min(player.rank, 3))
      .attr("data-skin", player.skinId)
      .attr("data-self", player.id === selfId);
    if (player.rank === 1 && !result.draw)
      spot.child(element("span").class("podium-crown").attr("role", "img").attr("aria-label", "Winner"));
    return spot.children(
      element("div").class("podium-figure").child(character(player.skinId)),
      element("div").class("podium-block").children(
        element("strong").class("podium-rank").text(player.rank),
        element("span").class("podium-name").attr("title", player.nickname).text(player.nickname),
      ),
    );
  });
}

export function resultsScreen(send, onExit) {
  const outcome = element("h1");
  const eyebrow = element("p").class("eyebrow results-eyebrow");
  const summary = element("p").class("result-summary");
  const podium = element("div").class("results-podium").attr("role", "list").attr("aria-label", "Podium");
  // Confetti pieces are built once and only animate on a win.
  const confetti = element("div").class("results-confetti").attr("aria-hidden", true).children(
    ...Array.from({ length: 18 }, (_, i) => element("i").attr("style",
      `--x:${(i * 37) % 100}%;--d:${((i * 0.29) % 2.4).toFixed(2)}s;--c:${["#ffd23f", "#3fd6ff", "#ff5d8f", "#a77bff", "#6ed66b"][i % 5]}`)),
  );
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
          element("div").class("results-hero").children(confetti, podium, eyebrow, outcome, summary),
          timer,
          element("div").class("result-actions").children(button, exit),
          note,
          lineup,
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
        const me = result.standings.find((player) => player.id === selfId);
        const text = headline(result, label, me, cooperative);
        eyebrow.text(text.eyebrow);
        outcome.text(text.title);
        summary.text(text.summary);
        podium.clear().children(...podiumSpots(result, selfId));
        lineup.clear();
        lineupPlayers.clear();
        standings.clear();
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

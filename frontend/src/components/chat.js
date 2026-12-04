import { element } from "../../framework/index.js";

export function chatPanel(onSend) {
  const log = element("div")
    .class("chat-log")
    .attr("role", "log")
    .attr("aria-label", "Lobby messages")
    .attr("aria-live", "polite")
    .attr("tabindex", "0");
  const empty = element("p")
    .class("muted")
    .text("No messages yet. Say hello to your rivals.");
  log.child(empty);
  const input = element("input")
    .attr("id", "chat-message")
    .attr("name", "message")
    .attr("placeholder", "Say hello…")
    .attr("autocomplete", "off");
  const send = element("button").attr("type", "submit").text("Send");
  const feedback = element("p").class("chat-feedback").attr("role", "status");
  const form = element("form")
    .class("chat-form")
    .children(
      element("label")
        .attr("for", "chat-message")
        .class("sr-only")
        .text("Chat message"),
      input,
      send,
    )
    .on("submit", (event) => {
      event.preventDefault();
      const text = input.node.value.trim();
      if (!text || [...text].length > 300) {
        feedback.text("Enter a message containing 1–300 characters.");
        return;
      }
      feedback.text("");
      onSend(text);
    });
  let ids = new Set();
  let rows = [];
  let pendingText;
  // Names take the sender's (lobby-unique) skin color; the leader gets a crown.
  // A sender who has left keeps the last color they were shown with.
  let roster = new Map();
  let leaderId;
  function paint({ playerId, name, crown }) {
    const player = roster.get(playerId);
    if (player) name.attr("data-skin", player.skinId);
    crown.attr("hidden", playerId !== leaderId);
  }
  // Scroll geometry has no Mini-Framework API; all content still uses builders.
  function append(message, forceScroll = false, history = false) {
    if (ids.has(message.id)) return;
    const nearBottom = !history && (forceScroll ||
      log.node.scrollHeight - log.node.scrollTop - log.node.clientHeight < 60);
    if (ids.size === 0) empty.remove();
    ids.add(message.id);
    const crown = element("span")
      .class("chat-leader")
      .attr("title", "Lobby leader")
      .attr("aria-label", "Lobby leader")
      .text("♛");
    const name = element("strong").children(
      crown,
      element("span").text(message.nickname),
    );
    const entry = { id: message.id, playerId: message.playerId, name, crown };
    paint(entry);
    const row = element("article")
      .class("chat-message")
      .children(
        element("div")
          .class("chat-meta")
          .children(
            name,
            element("time")
              .attr("datetime", new Date(message.timestamp).toISOString())
              .text(
                new Date(message.timestamp).toLocaleTimeString([], {
                  hour: "2-digit",
                  minute: "2-digit",
                }),
              ),
          ),
        element("p").text(message.text),
      );
    log.child(row);
    rows.push({ ...entry, row });
    if (rows.length > 50) {
      const old = rows.shift();
      ids.delete(old.id);
      old.row.remove();
    }
    if (nearBottom) log.node.scrollTop = log.node.scrollHeight;
  }
  return {
    root: element("section")
      .class("panel chat-panel")
      .children(element("h2").text("Lobby chat"), log, form, feedback),
    history(messages) {
      log.clear();
      ids = new Set();
      rows = [];
      if (!messages.length) log.child(empty);
      for (const message of messages) append(message, false, true);
      // History arrives just before the lobby becomes visible on join/resume.
      requestAnimationFrame(() => {
        log.node.scrollTop = log.node.scrollHeight;
      });
    },
    append,
    players(players, leader) {
      roster = new Map(players.map((player) => [player.id, player]));
      leaderId = leader;
      rows.forEach(paint);
    },
    acknowledge() {
      if (input.node.value.trim() === pendingText) input.value("");
      pendingText = undefined;
      feedback.text("");
    },
    pending(text) {
      pendingText = text;
    },
    error(message) {
      feedback.text(message);
    },
    lock(locked) {
      input.attr("disabled", locked);
      send.attr("disabled", locked);
    },
  };
}

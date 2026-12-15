import { element } from "../../framework/index.js";

// Pop-up notices for messages that do not belong to one form field: errors,
// information and good news. Errors stay until closed or resolved; the rest
// leave on their own. Notices sit above the page, never over the arena.
export const noticeLifetime = 5000;
const exitDuration = 180;
const maxNotices = 3;
const icons = { error: "!", info: "i", success: "✓" };
const titles = { error: "Something went wrong", info: "Heads up", success: "Nice!" };

export function createNotices({ sound = () => {}, schedule = setTimeout, cancel = clearTimeout } = {}) {
  // A manual popover joins the top layer, so notices also show above an open
  // modal dialog such as the profile editor.
  const root = element("section").class("notices").attr("aria-label", "Notifications").attr("popover", "manual");
  const entries = [];
  // One delegated listener closes any card, so cards add no listeners.
  const owners = new WeakMap();
  root.on("click", (event) => {
    const entry = owners.get(event.target.closest?.(".notice-close"));
    if (entry) remove(entry);
  });
  function raise() {
    const node = root.node;
    if (typeof node.showPopover !== "function") return;
    try {
      if (node.matches(":popover-open")) node.hidePopover();
      if (entries.length) node.showPopover();
    } catch { /* Not connected yet; shown on the next notice. */ }
  }
  function remove(entry, animate = true) {
    const index = entries.indexOf(entry);
    if (index < 0) return;
    entries.splice(index, 1);
    cancel(entry.timer);
    const done = () => { entry.card.remove(); if (!entries.length) raise(); };
    if (!animate) return done();
    entry.card.attr("data-leaving", true);
    schedule(done, exitDuration);
  }
  function show(text, { kind = "info", key = "", sticky = kind === "error", title = titles[kind] } = {}) {
    if (!text) return;
    // A notice with the same key replaces the older one instead of stacking.
    const old = key && entries.find((entry) => entry.key === key);
    if (old) remove(old, false);
    while (entries.length >= maxNotices) remove(entries[0], false);
    const close = element("button").attr("type", "button").class("notice-close")
      .attr("aria-label", "Dismiss notification").text("✕");
    const card = element("article").class("notice")
      .attr("data-kind", kind)
      // Errors interrupt screen readers; information waits its turn.
      .attr("role", kind === "error" ? "alert" : "status")
      .children(
        element("span").class("notice-icon").attr("aria-hidden", true).text(icons[kind]),
        element("div").class("notice-body").children(element("strong").text(title), element("p").text(text)),
        close,
      );
    const entry = { key, kind, text, card };
    owners.set(close.node, entry);
    if (!sticky) entry.timer = schedule(() => remove(entry), noticeLifetime);
    entries.push(entry);
    root.child(card);
    raise();
    sound(kind === "error" ? "notice.error" : "notice.info");
  }
  return {
    root,
    show,
    error: (text, options) => show(text, { ...options, kind: "error" }),
    info: (text, options) => show(text, { ...options, kind: "info" }),
    success: (text, options) => show(text, { ...options, kind: "success" }),
    dismiss(key) {
      for (const entry of entries.filter((item) => item.key === key)) remove(entry);
    },
    clear() {
      for (const entry of [...entries]) remove(entry, false);
    },
    // For tests and callers that need to know what is on screen.
    get current() { return entries.map(({ key, kind, text }) => ({ key, kind, text })); },
  };
}

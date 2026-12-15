import { element } from "../../framework/index.js";

export const skins = [
  { id: "red", name: "Ember", role: "The spark" },
  { id: "blue", name: "Cobalt", role: "Cool under pressure" },
  { id: "green", name: "Moss", role: "A little wild" },
  { id: "yellow", name: "Volt", role: "Pure energy" },
  { id: "purple", name: "Nova", role: "Out of this world" },
  { id: "pink", name: "Bubble", role: "Trouble in pink" },
  // Earned, not given. Each unlock has a one-line hint and an optional
  // target for progress that adds up across matches.
  { id: "lin", name: "Master Lin", role: "Bomb sage",
    unlock: { text: "Finish the tutorial to unlock Master Lin" } },
  { id: "reboot", name: "Reboot", role: "Boots up, blows up",
    unlock: { text: "Defeat Relay [AI] in a Solo match on Hard difficulty to unlock Reboot" } },
  { id: "jack", name: "Jack", role: "Cuts through anything",
    unlock: { target: 100, text: "Destroy 100 crates in any mode, added up across matches, to unlock Jack" } },
];

// Unlocks and crate progress live in localStorage beside the saved profile,
// so they survive reloads, new sessions and server restarts on this browser.
const unlockKey = "bomberman.unlocks";
const crateKey = "bomberman.crates";
function read(storage, key, fallback) {
  try { return JSON.parse(storage?.getItem(key) ?? "null") ?? fallback; } catch { return fallback; }
}
function write(storage, key, value) {
  try { storage?.setItem(key, JSON.stringify(value)); } catch { /* Kept for this page only. */ }
}
export function unlockedSkins(storage = globalThis.localStorage) {
  const list = read(storage, unlockKey, []);
  return new Set(Array.isArray(list) ? list.filter((id) => typeof id === "string") : []);
}
export function unlockSkin(id, storage = globalThis.localStorage) {
  const list = unlockedSkins(storage);
  if (list.has(id)) return false;
  list.add(id);
  write(storage, unlockKey, [...list]);
  return true;
}
export const isLocked = (skin, unlocked = unlockedSkins()) => !!skin?.unlock && !unlocked.has(skin.id);
export const unlockText = (skin) => `${skin.unlock.text}.`;

// Crates destroyed in finished matches, any mode. Each match counts once,
// even if its result is seen again after a refresh.
export function crateProgress(storage = globalThis.localStorage) {
  const value = read(storage, crateKey, {});
  return { total: Number.isFinite(value.total) ? value.total : 0, counted: Array.isArray(value.counted) ? value.counted : [] };
}

// A Solo win on Hard, by elimination or on lives when time runs out.
export const beatsHardRelay = (result, playerId) =>
  result?.mode === "solo" && result.difficulty === "hard" && result.winningSide === "humans" &&
  !!result.standings?.some((s) => s.id === playerId && !s.ai);

// Applies a finished match to the player's progress. Returns the skins it
// unlocked, in skin order.
export function recordMatch(result, playerId, storage = globalThis.localStorage) {
  const mine = result?.standings?.find((s) => s.id === playerId && !s.ai);
  if (!result?.matchId || !mine) return [];
  const unlocked = [];
  if (beatsHardRelay(result, playerId) && unlockSkin("reboot", storage)) unlocked.push("reboot");
  const progress = crateProgress(storage);
  if (!progress.counted.includes(result.matchId)) {
    progress.total += Math.max(0, mine.stats?.blocksDestroyed ?? 0);
    progress.counted = [...progress.counted, result.matchId].slice(-20);
    write(storage, crateKey, progress);
  }
  const jack = skins.find((skin) => skin.id === "jack");
  if (progress.total >= jack.unlock.target && unlockSkin("jack", storage)) unlocked.push("jack");
  return unlocked;
}

export function character(skinId) {
  const skin = skinId === "relay" ? {id:"relay",name:"Relay AI"} : skins.find((item) => item.id === skinId) ?? skins[0];
  return element("img")
    .class("character")
    .attr("src", `/assets/sprites/${skin.id}.svg`)
    .attr("alt", `${skin.name} character`)
    .attr("width", "48")
    .attr("height", "64");
}

export function skinPicker(onSelect, { storage = globalThis.localStorage } = {}) {
  let selected = "red";
  let unlocked = unlockedSkins(storage);
  let players = [];
  let selfId = "";
  let disabled = false;
  // A card the server just refused, marked until another one is picked.
  let flagged = "";
  const root = element("div")
    .class("skin-picker")
    .attr("role", "group")
    .attr("aria-label", "Character skins");
  const cards = skins.map((skin) => {
    const availability = element("span").class("skin-availability");
    // Locked cards stay focusable so hover and keyboard focus can show how
    // to earn them; aria-disabled keeps them out of selection.
    // On hover or focus the card shows its unlock hint as one sentence.
    const lock = skin.unlock ? element("span").class("skin-lock").attr("role", "tooltip").attr("id", `skin-lock-${skin.id}`).text(unlockText(skin)).attr("data-long", unlockText(skin).length > 60) : null;
    // Progress toward a target, such as crates destroyed so far.
    const bar = element("i");
    const progress = skin.unlock?.target ? element("span").class("skin-progress").attr("aria-hidden", true).child(bar) : null;
    const button = element("button")
      .attr("type", "button")
      .class("skin-card")
      .attr("data-skin", skin.id)
      .children(
        character(skin.id),
        element("strong").text(skin.name),
        availability,
        ...(progress ? [progress] : []),
        ...(lock ? [lock] : []),
      )
      .on("click", () => {
        if (isLocked(skin, unlocked)) return;
        selected = skin.id;
        flagged = "";
        refresh();
        onSelect(selected);
      })
      .on("animationend", (event) => {
        if (event.animationName === "skin-shake") button.removeAttr("data-shake");
      });
    root.child(button);
    return { skin, button, availability, lock, progress, bar };
  });
  function refresh() {
    const crates = crateProgress(storage).total;
    for (const { skin, button, availability, lock, progress, bar } of cards) {
      const owner = players.find((p) => p.skinId === skin.id);
      const occupied = !!owner && owner.id !== selfId;
      const locked = isLocked(skin, unlocked);
      button
        .attr("disabled", disabled || occupied)
        .attr("aria-pressed", selected === skin.id)
        .attr("data-locked", locked)
        .attr("data-unlockable", !!skin.unlock)
        .attr("data-error", flagged === skin.id)
        .attr("aria-disabled", locked)
        .attr("title", owner ? `Reserved by ${owner.nickname}` : skin.role);
      // The lock note replaces the tooltip while the skin is locked.
      if (locked) button.attr("aria-describedby", `skin-lock-${skin.id}`).removeAttr("title");
      else button.removeAttr("aria-describedby");
      lock?.attr("hidden", !locked);
      const done = Math.min(crates, skin.unlock?.target ?? 0);
      progress?.attr("hidden", !locked);
      if (progress) {
        bar.attr("style", `transform: scaleX(${done / skin.unlock.target})`);
        lock.text(`${unlockText(skin)} ${done} / ${skin.unlock.target} so far.`);
        lock.attr("data-long", true); // The count makes it longer still.
      }
      availability.text(
        locked ? (skin.unlock.target ? `Locked · ${done} / ${skin.unlock.target}` : "Locked") : occupied ? "Occupied" : selected === skin.id ? "Selected" : "Available",
      );
    }
  }
  refresh();
  return {
    root,
    get: () => selected,
    update(list, id, locked = false) {
      players = list;
      selfId = id;
      disabled = locked;
      if (players.some(p => p.skinId === selected && p.id !== selfId)) {
        const available = skins.find(skin => !isLocked(skin, unlocked) && !players.some(p => p.skinId === skin.id && p.id !== selfId));
        if (available) selected = available.id;
      }
      refresh();
    },
    select(id) {
      // A saved locked skin (for example after clearing storage) falls back.
      const skin = skins.find((item) => item.id === id);
      selected = skin && !isLocked(skin, unlocked) ? id : "red";
      refresh();
    },
    // Marks a refused card and shakes it once so the eye goes there.
    flag(id) {
      flagged = id;
      refresh();
      const card = cards.find((item) => item.skin.id === id)?.button;
      if (!card) return;
      card.removeAttr("data-shake");
      void card.node.offsetWidth; // Restart the shake on a repeated refusal.
      card.attr("data-shake", true);
    },
    clearFlag() {
      flagged = "";
      refresh();
    },
    // Re-reads storage after a new unlock.
    refreshUnlocks() {
      unlocked = unlockedSkins(storage);
      refresh();
    },
  };
}

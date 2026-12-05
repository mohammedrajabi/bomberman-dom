import { element } from "../../framework/index.js";

export const notificationLifetime = 5000;
const exitDuration = 200;
const names = {
  bomb: "Bomb Up", flame: "Flame Up", speed: "Speed Up",
  "bomb-push": "Bomb Push", "bomb-pass": "Bomb Pass",
  "block-pass": "Block Pass", detonator: "Detonator", "extra-life": "Extra Life",
};

function description(item, maxLives) {
  switch (item.type) {
    case "bomb": return `Carry up to ${item.bombCapacity} bombs at once.`;
    case "flame": return `Explosions reach ${item.flameRange} tiles in each direction.`;
    case "speed": return `Move at ${item.speed} tiles per second.`;
    case "bomb-push": return "Push bombs into a free adjacent tile.";
    case "bomb-pass": return "Walk through bombs. Blasts still hurt!";
    case "block-pass": return "Walk through destructible blocks, but not walls.";
    case "detonator": return "Bombs keep their fuse; set off your oldest early.";
    case "extra-life": return `${item.lives} lives remaining (maximum ${maxLives}).`;
  }
}

export function powerupNotifications({ schedule = setTimeout, cancel = clearTimeout } = {}) {
  const root = element("aside").class("powerup-notifications")
    .attr("aria-label", "Collected power-ups");
  const list = element("div").class("powerup-notification-list")
    .attr("role", "log").attr("aria-live", "polite").attr("aria-relevant", "additions");
  root.children(element("span").class("eyebrow").text("Power-ups"), list);
  const entries = [];
  function position(entry, index) {
    entry.node.attr("style", `--slot:${index}`);
  }
  function clear() {
    for (const entry of entries) { cancel(entry.timer); cancel(entry.removal); }
    entries.length = 0;
    list.clear();
  }
  return {
    root, clear,
    add(item, maxLives) {
      if (!names[item.type]) return;
      const card = element("article").class("powerup-notification-card")
        .attr("data-kind", item.type).children(
          element("img").attr("src", `/assets/sprites/up-${item.type}.svg`)
            .attr("alt", "").attr("width", 28).attr("height", 28),
          element("div").children(element("strong").text(names[item.type]),
            element("p").text(description(item, maxLives))),
          element("span").class("powerup-notification-progress").attr("aria-hidden", true),
        );
      const entry = { node: element("div").class("powerup-notification-slot").child(card) };
      position(entry, entries.length);
      entries.push(entry);
      list.child(entry.node);
      entry.timer = schedule(() => {
        card.attr("data-leaving", true);
        entry.removal = schedule(() => {
          entry.node.remove();
          entries.splice(entries.indexOf(entry), 1);
          entries.forEach(position);
        }, exitDuration);
      }, notificationLifetime);
    },
  };
}

import { element } from "../../framework/index.js";
import { character, skins } from "./characters.js";

const confettiCount = 14;

// A celebration card for each newly unlocked character: rays, confetti, the
// character itself and its name. Several unlocks play one after another.
export function unlockCelebration({ onReveal = () => {} } = {}) {
  const art = element("div").class("unlock-art");
  const name = element("h2").class("unlock-name").attr("id", "unlock-title");
  const role = element("p").class("unlock-role");
  const hint = element("p").class("unlock-hint");
  const ok = element("button").attr("type", "button").class("unlock-ok").text("Awesome!");
  const card = element("div").class("unlock-card").children(
    element("p").class("eyebrow unlock-eyebrow").text("NEW CHARACTER UNLOCKED"),
    art, name, role, hint, ok,
  );
  const root = element("dialog").class("unlock-dialog")
    .attr("aria-labelledby", "unlock-title")
    .attr("aria-describedby", "unlock-hint")
    .children(
      element("div").class("unlock-rays").attr("aria-hidden", true),
      element("div").class("unlock-confetti").attr("aria-hidden", true).children(
        ...Array.from({ length: confettiCount }, (_, i) => element("i").attr("style", `--i:${i}`)),
      ),
      card,
    );
  hint.attr("id", "unlock-hint");
  const queue = [];
  function next() {
    const id = queue.shift();
    const skin = skins.find((item) => item.id === id);
    if (!skin) return;
    root.attr("data-skin", skin.id);
    art.clear().child(character(skin.id));
    name.text(skin.name);
    role.text(skin.role);
    hint.text(`Pick ${skin.name} in your character picker.`);
    // Reopening restarts the entrance animations for the next character.
    root.node.showModal?.();
    ok.focus();
    onReveal(skin.id);
  }
  ok.on("click", () => root.node.close?.());
  // Escape or the button: show the next character, if any.
  root.on("close", next);
  return {
    root,
    show(ids) {
      queue.push(...ids.filter((id) => skins.some((skin) => skin.id === id)));
      if (!root.node.open) next();
    },
    get open() { return !!root.node.open; },
  };
}

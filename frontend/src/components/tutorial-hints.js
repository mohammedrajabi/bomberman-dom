import { element } from "../../framework/index.js";

const pool = 24;
const place = (node, cell) => node.attr("style", `transform: translate(${cell.x * 100}%, ${cell.y * 100}%)`);
const arrows = { up: "up", down: "down", left: "left", right: "right" };

// Draws a planHint() result inside the arena: marching arrows along the path,
// a labelled target tile, and the keys to press on the bottom wall row (never
// over playable tiles). Nodes are created once and reused; the DOM changes
// only when the hint itself changes.
export function tutorialHints({ keyLabel = (k) => k, bindings = () => ({}) } = {}) {
  const path = Array.from({ length: pool }, () => element("i").class("hint-step").attr("hidden", true));
  const label = element("span").class("hint-label");
  const target = element("div").class("hint-target").attr("hidden", true).child(label);
  const caps = {};
  const cap = (action) => (caps[action] = element("kbd").class("hint-key").attr("data-action", action));
  // One row fits the single wall row: left, up, down, right.
  const move = element("span").class("hint-move").children(cap("left"), cap("up"), cap("down"), cap("right"));
  const press = element("span").class("hint-press").children(cap("bomb"), cap("detonate"));
  const caption = element("span").class("hint-caption");
  const keys = element("div").class("hint-keys").attr("hidden", true).children(move, press, caption);
  const root = element("div").class("tutorial-hints").attr("aria-hidden", true).children(...path, target, keys);
  let shown = "";

  function labels() {
    const b = bindings();
    for (const action of ["up", "down", "left", "right", "bomb", "detonate"])
      caps[action].text(keyLabel(b[action]?.[0] ?? ""));
  }
  return {
    root,
    show(hint) {
      const signature = JSON.stringify(hint ?? null);
      if (signature === shown) return;
      shown = signature;
      const steps = hint?.path ?? [];
      path.forEach((node, i) => {
        const cell = steps[i];
        node.attr("hidden", !cell || i === steps.length - 1);
        if (!cell || i === steps.length - 1) return;
        const next = steps[i + 1];
        const dir = next.x > cell.x ? "right" : next.x < cell.x ? "left" : next.y > cell.y ? "down" : "up";
        place(node, cell).attr("data-dir", arrows[dir]).attr("data-order", i % 8);
      });
      target.attr("hidden", !hint?.target);
      if (hint?.target) {
        place(target, hint.target);
        label.text(hint.label).attr("hidden", !hint.label);
        // Labels near the top edge hang below the tile instead.
        target.attr("data-below", hint.target.y < 2);
      }
      const k = hint?.keys ?? {};
      const any = k.move || k.bomb || k.detonate;
      keys.attr("hidden", !any);
      if (!any) return;
      labels();
      move.attr("hidden", !k.move);
      for (const dir of ["up", "down", "left", "right"]) caps[dir].attr("data-active", k.move === dir);
      caps.bomb.attr("hidden", !k.bomb).attr("data-active", !!k.bomb);
      caps.detonate.attr("hidden", !k.detonate).attr("data-active", !!k.detonate);
      caption.text(k.bomb ? `Press ${keyLabel(bindings().bomb?.[0] ?? " ")}` : k.detonate ? `Press ${keyLabel(bindings().detonate?.[0] ?? "e")}` : "Move");
    },
    clear() { this.show(null); },
  };
}

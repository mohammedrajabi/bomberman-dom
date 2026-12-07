import { element } from "../../framework/index.js";

// Stable entity IDs reconcile effects without rebuilding the arena.
export function combatRenderer(arena) {
  const bombs = element("div").class("bomb-layer").attr("aria-hidden", true);
  const flames = element("div").class("flame-layer").attr("aria-hidden", true);
  const effects = element("div")
    .class("combat-effects")
    .attr("aria-hidden", true);
  const items = element("div").class("powerup-layer");
  arena.children(items, bombs, flames, effects);
  const itemNodes = new Map();
  let matchId;
  let tiles = [];
  let types = [];
  let lastEvent = 0;
  const bombNodes = new Map();
  const flameNodes = new Map();
  const tileStyle = (cell) =>
    `left:calc(${cell.x} * var(--tile));top:calc(${cell.y} * var(--tile))`;

  function destroy(cell, animate) {
    const index = cell.y * 15 + cell.x;
    if (!tiles[index] || types[index] !== "block") return;
    types[index] = "empty";
    tiles[index].removeClass("tile-block").class("tile-empty");
    if (
      animate &&
      !window.matchMedia("(prefers-reduced-motion: reduce)").matches
    ) {
      const debris = element("div")
        .class("block-debris")
        .attr("style", tileStyle(cell));
      debris.on("animationend", () => debris.remove());
      debris.on("animationcancel", () => debris.remove());
      effects.child(debris);
    }
  }

  // Sudden death: a tile due to close shows a hazard warning, then a themed
  // wall drops onto it. The tile itself only swaps class once, when it closes.
  const closingNodes = new Map();
  const reduced = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  function warnClosing(cell, lead) {
    const index = cell.y * 15 + cell.x;
    if (!tiles[index] || types[index] === "wall" || closingNodes.has(index)) return;
    const node = element("div").class("closing-warning")
      .attr("style", `${tileStyle(cell)};--lead:${Math.max(0, Math.round(lead))}ms`);
    closingNodes.set(index, node);
    effects.child(node);
  }
  function close(cell, animate) {
    const index = cell.y * 15 + cell.x;
    closingNodes.get(index)?.remove();
    closingNodes.delete(index);
    if (!tiles[index] || types[index] === "wall") return false;
    tiles[index].removeClass("tile-" + types[index]).class("tile-wall");
    types[index] = "wall";
    if (animate && !reduced()) {
      const drop = element("div").class("wall-drop").attr("style", tileStyle(cell));
      drop.on("animationend", () => drop.remove());
      drop.on("animationcancel", () => drop.remove());
      effects.child(drop);
    }
    return true;
  }

  function addBomb(bomb, time) {
    const existing = bombNodes.get(bomb.id);
    if (existing) {
      if (existing.bombX !== bomb.x || existing.bombY !== bomb.y) {
        existing.attr("style", `transform:translate3d(calc(${bomb.x} * var(--tile)),calc(${bomb.y} * var(--tile)),0);--fuse:${existing.fuseDuration}ms`);
        existing.bombX = bomb.x; existing.bombY = bomb.y;
      }
      if (existing.triggered !== !!bomb.triggered) {
        existing.attr("data-triggered", !!bomb.triggered);
        existing.triggered = !!bomb.triggered;
      }
      return;
    }
    const duration = Math.max(50, bomb.explodeAt - time);
    const node = element("div")
      .class("combat-bomb")
      .attr("data-bomb-id", bomb.id)
      .attr("data-manual", !!bomb.manual)
      .attr("data-triggered", !!bomb.triggered)
      .attr(
        "style",
        `transform:translate3d(calc(${bomb.x} * var(--tile)),calc(${bomb.y} * var(--tile)),0);--fuse:${duration}ms`,
      )
      .children(
        element("span").class("bomb-body"),
        element("span").class("bomb-spark"),
      );
    bombs.child(node);
    node.bombX = bomb.x; node.bombY = bomb.y;
    node.fuseDuration = duration; node.triggered = !!bomb.triggered;
    bombNodes.set(bomb.id, node);
  }

  function addFlame(flame, time) {
    if (flameNodes.has(flame.id)) return;
    const group = element("div")
      .class("flame-group")
      .attr("data-flame-id", flame.id);
    if (Number.isFinite(flame.expiresAt) && Number.isFinite(time))
      group.attr("style", `--flame-life:${Math.max(1,flame.expiresAt-time)}ms`);
    const center = flame.tiles[0];
    const cells = new Set(flame.tiles.map(p => p.y * 15 + p.x));
    for (const cell of flame.tiles) {
      const dx = Math.sign(cell.x - center.x), dy = Math.sign(cell.y - center.y);
      const end = !cells.has((cell.y + dy) * 15 + cell.x + dx);
      const shape = dx || dy ? end ? "tip" : "ray" : "core";
      const angle = dx > 0 ? 0 : dx < 0 ? 180 : dy > 0 ? 90 : 270;
      group.child(
        element("div").class("combat-flame flame-"+shape).attr("style", tileStyle(cell)+";--angle:"+angle+"deg"),
      );
    }
    flames.child(group);
    flameNodes.set(flame.id, group);
  }

  function prune(nodes, current) {
    const ids = new Set(current.map((entity) => entity.id));
    for (const [id, node] of nodes) {
      if (!ids.has(id)) {
        node.remove();
        nodes.delete(id);
      }
    }
  }

  function addItem(item) {
    if (itemNodes.has(item.id)) return;
    const node = element("div").class("arena-powerup").attr("style", tileStyle(item))
      .attr("data-item-id", item.id).attr("data-kind", item.type)
      .attr("role", "img").attr("aria-label", item.type + " upgrade");
    items.child(node);
    itemNodes.set(item.id, node);
  }

  function removeItem(item, collected) {
    const node = itemNodes.get(item.id);
    if (!node) return;
    itemNodes.delete(item.id);
    if (collected && !window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      node.removeAttr("data-item-id").class("pickup-flash");
      effects.child(node);
      node.on("animationend", event => {
        if (event.animationName === "pickup-flash") node.remove();
      });
      node.on("animationcancel", event => {
        if (event.animationName === "pickup-flash") node.remove();
      });
    } else node.remove();
  }

  const projected = new Map();
  let marked = new Set();
  function updateWarnings(bombs) {
    const next = new Map(bombs.filter(b => b.reach).map(b => [b.id,b]));
    if (next.size === projected.size && [...next].every(([id,b]) =>
      projected.get(id)?.x === b.x && projected.get(id)?.y === b.y &&
      projected.get(id)?.reach.every((n,i) => n === b.reach[i]))) return;
    projected.clear();
    const indices = new Set();
    for (const [id,b] of next) {
      projected.set(id,{...b,reach:[...b.reach]});
      const origin = b.y * 15 + b.x;
      indices.add(origin);
      const offsets = [-15,15,-1,1];
      b.reach.forEach((length,i) => {
        for (let n=1;n<=length;n++) indices.add(origin+n*offsets[i]);
      });
    }
    for (const i of marked) if (!indices.has(i)) tiles[i].removeClass("blast-warning");
    for (const i of indices) if (!marked.has(i)) tiles[i].class("blast-warning");
    marked = indices;
  }
  function clear() {
    updateWarnings([]);
    items.clear();
    itemNodes.clear();
    bombs.clear();
    flames.clear();
    effects.clear();
    closingNodes.clear();
    bombNodes.clear();
    flameNodes.clear();
  }

  return {
    clear,
    warnClosing,
    release() { clear(); matchId = undefined; tiles = []; types = []; },
    start(id, nodes, kinds, sequence) {
      if (id !== matchId || tiles !== nodes) clear();
      else {
        effects.clear();
        closingNodes.clear();
        // Restart fuse and flame envelopes against the server's restored clock.
        bombs.clear(); bombNodes.clear();
        flames.clear(); flameNodes.clear();
        for (let i = 0; i < nodes.length; i++)
          if (types[i] !== kinds[i]) nodes[i].removeClass("tile-"+types[i]).class("tile-"+kinds[i]);
      }
      matchId = id;
      tiles = nodes;
      types = [...kinds];
      lastEvent = sequence ?? 0;
    },
    snapshot(data) {
      if (data.matchId !== matchId || (data.eventSequence ?? 0) < lastEvent) return;
      for (const item of data.powerups ?? []) addItem(item);
      if (itemNodes.size) prune(itemNodes, data.powerups ?? []);
      for (const cell of data.destroyedBlocks ?? []) destroy(cell, true);
      for (const cell of data.closedCells ?? []) close(cell, true);
      updateWarnings(data.bombs ?? []);
      for (const bomb of data.bombs ?? []) addBomb(bomb, data.serverTime);
      for (const flame of data.flames ?? []) addFlame(flame, data.serverTime);
      prune(bombNodes, data.bombs ?? []);
      prune(flameNodes, data.flames ?? []);
      lastEvent = Math.max(lastEvent, data.eventSequence ?? 0);
    },
    event(event) {
      if (event.matchId !== matchId || event.sequence <= lastEvent) return;
      lastEvent = event.sequence;
      if (event.event === "powerup.spawned") addItem(event.data);
      if (event.event === "powerup.collected") removeItem(event.data, true);
      if (event.event === "powerup.destroyed") removeItem(event.data, false);
      if (event.event === "bomb.placed") { addBomb(event.data, event.serverTime); updateWarnings([...projected.values(), event.data]); }
      if (event.event === "bomb.pushed") {
        addBomb(event.data, event.serverTime);
        updateWarnings([...projected.values(), event.data]);
      }
      if (event.event === "bomb.detonated") addBomb(event.data, event.serverTime);
      if (event.event === "bomb.exploded") {
        updateWarnings([...projected.values()].filter(b => b.id !== event.data.bombId));
        bombNodes.get(event.data.bombId)?.remove();
        bombNodes.delete(event.data.bombId);
        addFlame(event.data, event.serverTime);
      }
      if (event.event === "block.destroyed") destroy(event.data, true);
      if (event.event === "arena.closed") close(event.data, true);
      return true;
    },
  };
}

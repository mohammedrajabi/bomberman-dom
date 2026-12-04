import { defaultBindings, bindingKey } from "./preferences.js";

function typing(target) {
  return (
    target?.isContentEditable ||
    ["INPUT", "TEXTAREA", "SELECT", "BUTTON", "SUMMARY"].includes(target?.tagName)
  );
}

// Last pressed direction wins. Listeners only exist while the game is active.
export function createKeyboardController(
  send,
  { target = window, page = document, onBomb = () => {}, onDetonate = () => {}, getBindings = () => defaultBindings } = {},
) {
  const held = new Map();
  let sequence = 0;
  let direction = "down";
  let moving = false;
  let movementEnabled = true;
  let spaceHeld = false;
  let detonateHeld = false;
  let blocked = false;

  function update() {
    if (!movementEnabled) return;
    const next = [...held.values()].at(-1);
    const nextMoving = !!next;
    const nextDirection = next ?? direction;
    if (nextMoving === moving && nextDirection === direction) return;
    moving = nextMoving;
    direction = nextDirection;
    send({ sequence: ++sequence, direction, moving });
  }

  function stop() {
    spaceHeld = false;
    detonateHeld = false;
    held.clear();
    update();
  }
  function keydown(event) {
    if (blocked || typing(event.target)) return;
    const key = bindingKey(event);
    const bindings = getBindings();
    if (bindings.detonate?.includes(key)) {
      event.preventDefault();
      if (!event.repeat && !detonateHeld) {
        detonateHeld = true;
        onDetonate();
      }
      return;
    }
    if (bindings.bomb.includes(key)) {
      event.preventDefault();
      if (!event.repeat && !spaceHeld) {
        spaceHeld = true;
        onBomb();
      }
      return;
    }
    const next = ["up", "down", "left", "right"].find(action => bindings[action].includes(key));
    if (!next) return;
    event.preventDefault();
    if (event.repeat) return;
    held.set(event.code || key, next);
    update();
  }
  function keyup(event) {
    const key = event.key.toLowerCase();
    if (getBindings().detonate?.includes(key)) {
      detonateHeld = false;
      return;
    }
    if (getBindings().bomb.includes(key === "spacebar" ? " " : key)) {
      spaceHeld = false;
      return;
    }
    if (!held.has(event.code || key)) return;
    if (!typing(event.target)) event.preventDefault();
    held.delete(event.code || key);
    update();
  }
  function focus(event) {
    if (typing(event.target)) stop();
  }
  function visibility() {
    if (page.hidden) stop();
  }

  target.addEventListener("keydown", keydown);
  target.addEventListener("keyup", keyup);
  target.addEventListener("blur", stop);
  target.addEventListener("focusin", focus);
  page.addEventListener("visibilitychange", visibility);
  return {
    stop,
    setBlocked(value) {
      stop();
      blocked = value;
    },
    // The server discarded the old intent. Retain physical keys and send a
    // fresh sequence only once the authoritative player can move again.
    resetMovement(enabled) {
      movementEnabled = enabled;
      moving = false;
      update();
    },
    destroy({ notify = true } = {}) {
      if (notify) stop();
      else held.clear();
      target.removeEventListener("keydown", keydown);
      target.removeEventListener("keyup", keyup);
      target.removeEventListener("blur", stop);
      target.removeEventListener("focusin", focus);
      page.removeEventListener("visibilitychange", visibility);
    },
  };
}

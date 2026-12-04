export const defaultBindings = {
  up: ["w", "arrowup"],
  down: ["s", "arrowdown"],
  left: ["a", "arrowleft"],
  right: ["d", "arrowright"],
  bomb: [" "],
  detonate: ["e"],
};
export const keyLabel = (key) =>
  key === " "
    ? "Space"
    : key.startsWith("arrow")
      ? "Arrow " + key.slice(5)
      : key.toUpperCase();
export function bindingKey(event) {
  if (event.ctrlKey || event.altKey || event.metaKey || event.isComposing)
    return undefined;
  const key = event.key?.toLowerCase();
  return key === "spacebar" ? " " : key;
}
export function validBinding(key) {
  return (
    typeof key === "string" &&
    (/^[a-z0-9]$/.test(key) ||
      [" ", "arrowup", "arrowdown", "arrowleft", "arrowright"].includes(key))
  );
}
const storageKey = "bomberman.game-settings.v1";
export function createGamePreferences(storage) {
  let bindings = structuredClone(defaultBindings),
    showFPS = true;
  try {
    storage ??= window.localStorage;
    const saved = JSON.parse(storage.getItem(storageKey));
    let candidate = saved?.bindings;
    if (candidate && !Object.hasOwn(candidate,"detonate")) {
      const used = Object.values(candidate).flat();
      const key = [..."erfqzxctgvbhnujmikolpasywd"].find(key => !used.includes(key));
      candidate = {...candidate,detonate:[key]};
    }
    const keys = Object.values(candidate ?? {}).flat();
    if (
      Object.keys(candidate ?? {}).length ===
        Object.keys(defaultBindings).length &&
      Object.keys(defaultBindings).every(
        (action) =>
          Array.isArray(candidate?.[action]) &&
          candidate[action].length === defaultBindings[action].length &&
          candidate[action].every(validBinding),
      ) &&
      new Set(keys).size === keys.length
    )
      bindings = candidate;
    if (typeof saved?.showFPS === "boolean") showFPS = saved.showFPS;
  } catch {
    /* Storage may be disabled. */
  }
  function save() {
    try {
      storage?.setItem(storageKey, JSON.stringify({ bindings, showFPS }));
    } catch {
      /* Memory fallback. */
    }
  }
  return {
    get bindings() {
      return structuredClone(bindings);
    },
    get showFPS() {
      return showFPS;
    },
    bind(action, index, key) {
      if (
        !Object.hasOwn(defaultBindings, action) ||
        index < 0 ||
        index >= bindings[action].length ||
        !Number.isInteger(index) ||
        !validBinding(key)
      )
        return "Use a letter, number, arrow key or Space.";
      if (
        Object.entries(bindings).some(([name, keys]) =>
          keys.some(
            (value, slot) =>
              value === key && (name !== action || slot !== index),
          ),
        )
      )
        return "That key is already assigned. Choose another key.";
      bindings[action][index] = key;
      save();
      return "";
    },
    reset() {
      bindings = structuredClone(defaultBindings);
      save();
    },
    setFPS(value) {
      showFPS = !!value;
      save();
    },
  };
}

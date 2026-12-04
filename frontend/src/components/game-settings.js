import { element } from "../../framework/index.js";
import { bindingKey, keyLabel } from "../game/preferences.js";

export function gameSettings({
  preferences,
  audio,
  onOpen,
  onClose,
  onChange,
}) {
  let capture,
    opened = false;
  const bindingButtons = [];
  const feedback = element("p")
    .class("settings-feedback")
    .attr("role", "status");
  const closeButton = element("button")
    .attr("type", "button")
    .class("secondary compact")
    .text("Close")
    .on("click", () => close());
  const panel = element("dialog")
    .class("game-settings")
    .attr("aria-labelledby", "game-settings-title");
  const trigger = element("button")
    .attr("type", "button")
    .class("secondary compact")
    .attr("aria-label", "Game settings")
    .attr("aria-haspopup", "dialog")
    .attr("aria-expanded", false)
    .text("⚙ Settings")
    .on("click", open);
  function clearCapture() {
    capture = undefined;
    for (const { action, slot, button } of bindingButtons)
      button
        .text(keyLabel(preferences.bindings[action][slot]))
        .attr("aria-pressed", false);
  }
  function section(label, icon) {
    return element("fieldset").child(
      element("legend").children(
        element("span")
          .class("settings-section-icon")
          .attr("aria-hidden", true)
          .text(icon),
        element("span").text(label),
      ),
    );
  }
  const controls = section("Controls", "⌨").class("settings-controls");
  for (const [action, keys] of Object.entries(preferences.bindings)) {
    const label = action === "bomb" ? "Place bomb" : action === "detonate" ? "Detonate" : "Move " + action;
    const row = element("div")
      .class("binding-row")
      .child(
        element("span").text(
          label,
        ),
      );
    keys.forEach((key, slot) => {
      const button = element("button")
        .attr("type", "button")
        .class("secondary compact binding-button")
        .attr(
          "aria-label",
          label +
            " binding " +
            (slot + 1),
        )
        .attr("aria-pressed", false)
        .text(keyLabel(key))
        .on("click", () => {
          clearCapture();
          capture = { action, slot };
          button.text("Press key…").attr("aria-pressed", true);
          feedback.text("Press a letter, number, arrow key or Space.");
        });
      bindingButtons.push({ action, slot, button });
      row.child(button);
    });
    controls.child(row);
  }
  controls.children(
    element("p")
      .class("muted")
      .text("Select a binding, then press its new key."),
    element("button")
      .attr("type", "button")
      .class("secondary compact")
      .text("Reset controls")
      .on("click", () => {
        preferences.reset();
        clearCapture();
        feedback.text("");
        onChange();
      }),
  );
  function toggle(label, value, change) {
    const input = element("input")
      .attr("type", "checkbox")
      .attr("role", "switch")
      .checked(value)
      .on("change", (e) => change(e.target.checked));
    return {
      input,
      row: element("label")
        .class("settings-toggle")
        .children(element("span").text(label), input),
    };
  }
  const audioFields = section("Audio", "♫");
  const refreshAudio = [];
  if (audio) {
    // Mute all locks the other audio controls, and a sound that is switched
    // off locks its own volume bar. Saved values are kept either way.
    const locks = [];
    const syncAudioLocks = () => {
      for (const { control, locked } of locks)
        control.attr("disabled", locked());
    };
    const master = toggle("Mute all", audio.settings.muted, (value) => {
      audio.set({ muted: value });
      syncAudioLocks();
    });
    audioFields.child(master.row);
    refreshAudio.push(() => master.input.checked(audio.settings.muted));
    for (const [key, label] of [
      ["effects", "Sound effects"],
      ["music", "Background music"],
    ]) {
      const enabled = key + "Enabled";
      const check = toggle(label, audio.settings[enabled], (value) => {
        audio.set({ [enabled]: value });
        syncAudioLocks();
      });
      const number = element("output").text(
        Math.round(audio.settings[key] * 100) + "%",
      );
      const slider = element("input")
        .attr("type", "range")
        .attr("min", 0)
        .attr("max", 100)
        .attr("value", Math.round(audio.settings[key] * 100))
        .on("input", (e) => {
          audio.set({ [key]: e.target.valueAsNumber / 100 });
          number.text(e.target.value + "%");
        });
      audioFields.children(
        check.row,
        element("label")
          .class("settings-volume")
          .children(element("span").text(label + " volume"), slider, number),
      );
      refreshAudio.push(() => {
        check.input.checked(audio.settings[enabled]);
        slider.value(String(Math.round(audio.settings[key] * 100)));
        number.text(Math.round(audio.settings[key] * 100) + "%");
      });
      locks.push(
        { control: check.input, locked: () => audio.settings.muted },
        { control: slider, locked: () => audio.settings.muted || !audio.settings[enabled] },
      );
    }
    syncAudioLocks();
    refreshAudio.push(syncAudioLocks);
  } else audioFields.child(element("p").text("Audio is unavailable."));
  const fps = toggle("Show FPS", preferences.showFPS, (value) => {
    preferences.setFPS(value);
    onChange();
  });
  panel.children(
    element("header").children(
      element("div").children(
        element("h2").attr("id", "game-settings-title").text("Settings"),
        element("p").class("muted").text("Saved on this browser"),
      ),
      closeButton,
    ),
    element("div")
      .class("settings-sections")
      .children(controls, audioFields, section("Display", "▣").child(fps.row)),
    feedback,
    element("p")
      .class("muted")
      .text("The multiplayer match continues while settings are open."),
  );
  panel.on("keydown", (e) => {
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      close();
      return;
    }
    if (capture) {
      e.preventDefault();
      e.stopPropagation();
      if (e.repeat) return;
      const error = preferences.bind(
        capture.action,
        capture.slot,
        bindingKey(e),
      );
      feedback.text(error);
      if (!error) {
        clearCapture();
        onChange();
      }
    }
  });
  panel.on("cancel", (e) => {
    e.preventDefault();
    close();
  });
  // A queued close event can arrive after the dialog has already reopened.
  panel.on("close", () => { if (!panel.node.open) finish(); });
  function open() {
    if (opened) return;
    opened = true;
    trigger.attr("aria-expanded", true);
    onOpen();
    clearCapture();
    feedback.text("");
    fps.input.checked(preferences.showFPS);
    refreshAudio.forEach((fn) => fn());
    panel.node.showModal();
    closeButton.focus();
  }
  function finish() {
    if (!opened) return;
    opened = false;
    trigger.attr("aria-expanded", false);
    clearCapture();
    onClose();
  }
  function close() {
    if (!opened) return;
    panel.node.close();
    finish();
  }
  return {
    trigger,
    panel,
    close,
    get opened() {
      return opened;
    },
  };
}

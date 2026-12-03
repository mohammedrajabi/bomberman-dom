import { element } from "../../framework/index.js";

export function audioSettings(audio) {
  const mute = element("input")
    .attr("type", "checkbox")
    .checked(audio.settings.muted)
    .on("change", (e) => audio.set({ muted: e.target.checked }));
  function slider(key, label) {
    const range = element("input")
      .attr("type", "range")
      .attr("min", "0")
      .attr("max", "100")
      .attr("value", Math.round(audio.settings[key] * 100))
      .on("input", (e) => audio.set({ [key]: e.target.valueAsNumber / 100 }));
    return element("label").children(element("span").text(label), range);
  }
  return element("details")
    .class("audio-settings")
    .children(
      element("summary").text("Sound"),
      element("div")
        .class("audio-options")
        .children(
          element("label").children(element("span").text("Mute all"), mute),
          slider("music", "Music"),
          slider("effects", "Effects"),
        ),
    );
}

import { element } from "../../framework/index.js";

export const skins = [
  { id: "red", name: "Ember", role: "The spark" },
  { id: "blue", name: "Cobalt", role: "Cool under pressure" },
  { id: "green", name: "Moss", role: "A little wild" },
  { id: "yellow", name: "Volt", role: "Pure energy" },
  { id: "purple", name: "Nova", role: "Out of this world" },
  { id: "pink", name: "Bubble", role: "Trouble in pink" },
];

export function character(skinId) {
  const skin = skinId === "relay" ? {id:"relay",name:"Relay AI"} : skins.find((item) => item.id === skinId) ?? skins[0];
  return element("img")
    .class("character")
    .attr("src", `/assets/sprites/${skin.id}.svg`)
    .attr("alt", `${skin.name} character`)
    .attr("width", "48")
    .attr("height", "64");
}

export function skinPicker(onSelect) {
  let selected = "red";
  let players = [];
  let selfId = "";
  let disabled = false;
  const root = element("div")
    .class("skin-picker")
    .attr("role", "group")
    .attr("aria-label", "Character skins");
  const cards = skins.map((skin) => {
    const availability = element("span").class("skin-availability");
    const button = element("button")
      .attr("type", "button")
      .class("skin-card")
      .children(
        character(skin.id),
        element("strong").text(skin.name),
        availability,
      )
      .on("click", () => {
        selected = skin.id;
        refresh();
        onSelect(selected);
      });
    root.child(button);
    return { skin, button, availability };
  });
  function refresh() {
    for (const { skin, button, availability } of cards) {
      const owner = players.find((p) => p.skinId === skin.id);
      const occupied = !!owner && owner.id !== selfId;
      button
        .attr("disabled", disabled || occupied)
        .attr("aria-pressed", selected === skin.id)
        .attr("title", owner ? `Reserved by ${owner.nickname}` : skin.role);
      availability.text(
        occupied ? "Occupied" : selected === skin.id ? "Selected" : "Available",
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
        const available = skins.find(skin => !players.some(p => p.skinId === skin.id && p.id !== selfId));
        if (available) selected = available.id;
      }
      refresh();
    },
    select(id) {
      selected = id;
      refresh();
    },
  };
}

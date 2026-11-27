import { element } from "../../framework/index.js";
import { skinPicker } from "./characters.js";

export function profileForm({ editing = false, onSubmit }) {
  const inputId = editing ? "profile-nickname" : "join-nickname";
  const nickname = element("input")
    .attr("id", inputId)
    .attr("name", "nickname")
    .attr("placeholder", "Your arcade alias")
    .attr("autocomplete", "off")
    .attr("required", true);
  const picker = skinPicker(() => {});
  const submit = element("button")
    .attr("type", "submit")
    .class("primary")
    .text(editing ? "Save profile" : "Join lobby");
  const root = element("form")
    .class("profile-form")
    .children(
      element("label").attr("for", inputId).text("Nickname · 2–16 characters"),
      nickname,
      element("p").class("field-label").text("Choose your character"),
      picker.root,
      submit,
    )
    .on("submit", (event) => {
      event.preventDefault();
      onSubmit({ nickname: nickname.node.value, skinId: picker.get() });
    });
  return {
    root,
    setProfile(player) {
      nickname.value(player.nickname);
      picker.select(player.skinId);
    },
    update(players, selfId, locked) {
      picker.update(players, selfId, locked);
      submit.attr("disabled", locked);
      nickname.attr("disabled", locked);
    },
  };
}

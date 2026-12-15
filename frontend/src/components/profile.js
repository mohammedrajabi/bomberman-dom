import { element } from "../../framework/index.js";
import { skinPicker } from "./characters.js";

const storageKey = "bomberman.profile";

export function profileForm({ editing = false, onSubmit, onSkin = () => {} }) {
  const inputId = editing ? "profile-nickname" : "join-nickname";
  const nickname = element("input")
    .attr("id", inputId)
    .attr("name", "nickname")
    .attr("placeholder", "Your arcade alias")
    .attr("autocomplete", "off")
    .attr("required", true);
  // Picking another card clears a refusal shown for the previous one.
  const picker = skinPicker((id) => { skinError.text(""); onSkin(id); });
  if (!editing) {
    try {
      const saved = JSON.parse(localStorage.getItem(storageKey));
      if (typeof saved?.nickname === "string" && typeof saved?.skinId === "string") {
        nickname.value(saved.nickname);
        picker.select(saved.skinId);
      }
    } catch { /* The form remains usable when local storage is unavailable. */ }
  }
  const hint = element("p").class("field-error").attr("id",inputId+"-hint").attr("role","status");
  nickname.attr("aria-describedby", inputId+"-hint");
  function validate() {
    const name = nickname.node.value.trim();
    const valid = [...name].length >= 2 && [...name].length <= 16 && !/\p{Cc}/u.test(name);
    nickname.attr("aria-invalid", !valid);
    hint.text(valid ? "" : "Use 2–16 characters. Spaces at the ends are ignored.");
    return valid;
  }
  nickname.on("input",validate);
  // Server refusals for a skin appear under the picker, beside the card.
  const skinError = element("p").class("field-error skin-error").attr("id", inputId+"-skin-error").attr("role","status");
  const submit = element("button")
    .attr("type", "submit")
    .class("primary")
    .text(editing ? "Save profile" : "Join lobby");
  const root = element("form")
    .class("profile-form")
    .children(
      element("label").attr("for", inputId).text("Nickname · 2–16 characters"),
      nickname,
      hint,
      element("p").class("field-label").text("Choose your character"),
      picker.root,
      skinError,
      submit,
    )
    .on("submit", (event) => {
      event.preventDefault();
      if (!validate()) { nickname.focus(); return; }
      onSubmit({ nickname: nickname.node.value, skinId: picker.get() });
    });
  return {
    root,
    focus: () => nickname.focus(),
    setProfile(player) {
      nickname.value(player.nickname);
      validate();
      picker.select(player.skinId);
      if (!editing) {
        try { localStorage.setItem(storageKey, JSON.stringify({nickname:player.nickname, skinId:player.skinId})); }
        catch { /* Keep the current form values in memory. */ }
      }
    },
    refreshUnlocks: () => picker.refreshUnlocks(),
    // Shows a server refusal on the field it is about. Returns false for
    // refusals that belong to no field, which the caller shows elsewhere.
    reject(code, message) {
      if (code === "nickname_taken" || code === "invalid_nickname") {
        nickname.attr("aria-invalid", true);
        hint.text(code === "nickname_taken" ? "That nickname is taken. Try another one." : message);
        nickname.focus();
        return true;
      }
      if (code === "skin_taken" || code === "invalid_skin") {
        picker.flag(picker.get());
        skinError.text(code === "skin_taken" ? "Someone already picked this character. Choose another one." : message);
        return true;
      }
      return false;
    },
    clearErrors() {
      skinError.text("");
      picker.clearFlag();
      validate();
    },
    update(players, selfId, locked, editable = false) {
      picker.update(players, selfId, locked && !editable);
      submit.attr("disabled", locked);
      nickname.attr("disabled", locked && !editable);
    },
  };
}

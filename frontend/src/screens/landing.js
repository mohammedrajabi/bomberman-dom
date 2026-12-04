import { element } from "../../framework/index.js";

export function landingScreen(onEnter) {
  return element("section")
    .class("cabinet")
    .attr("aria-labelledby", "title")
    .children(
      element("div").class("menu-art").attr("aria-hidden", true),
      element("h1")
        .attr("id", "title")
        .children(
          element("span").text("BOMBERMAN"),
          element("span").class("title-dom").text("— DOM —"),
        ),
      element("p").class("intro").text("Solo, Co-Op or Free-for-All · One shared arena"),
      element("button")
        .attr("type", "button")
        .text("Enter arena")
        .on("click", onEnter),
    );
}

import { element } from "../../framework/index.js";

// The main menu: enter the arena, or learn the game in the tutorial first.
export function landingScreen(onEnter, onTutorial) {
  return element("section")
    .class("cabinet")
    .attr("aria-labelledby", "title")
    .children(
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
      element("button")
        .attr("type", "button")
        .class("menu-tutorial")
        .text("Tutorial")
        .on("click", onTutorial),
    );
}

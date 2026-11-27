import { element } from "../../framework/index.js";

export function landingScreen({ status, detail, onPing, onReconnect }) {
  return element("main")
    .class("arcade")
    .children(
      element("header")
        .class("masthead")
        .children(
          element("span").text("B / DOM"),
          element("span").text("PROJECT FOUNDATION · M0"),
        ),
      element("section")
        .class("cabinet")
        .attr("aria-labelledby", "title")
        .children(
          element("p").class("eyebrow").text("THE ARENA IS TAKING SHAPE"),
          element("h1")
            .attr("id", "title")
            .children(
              element("span").text("BOMBERMAN"),
              element("span").class("title-dom").text("— DOM —"),
            ),
          element("p")
            .class("intro")
            .text("A classic arcade rivalry. A new browser arena."),
          element("div")
            .class("connection")
            .attr("role", "status")
            .attr("aria-live", "polite")
            .children(
              element("p").class("eyebrow").text("SERVER CONNECTION"),
              element("p").class("status").bindText(status),
              element("p").class("detail").bindText(detail),
            ),
          element("div")
            .class("actions")
            .children(
              element("button")
                .attr("type", "button")
                .text("Test connection")
                .on("click", onPing),
              element("button")
                .attr("type", "button")
                .class("secondary")
                .text("Reconnect")
                .on("click", onReconnect),
            ),
          element("p")
            .class("footnote")
            .text(
              "Foundation online. Multiplayer gameplay arrives in later milestones.",
            ),
        ),
      element("footer").children(
        element("span").text("CUSTOM MINI-FRAMEWORK"),
        element("span").text("GO + WEBSOCKETS"),
      ),
    );
}

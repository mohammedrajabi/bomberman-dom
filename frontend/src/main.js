import { element, state, createRouter } from "../framework/index.js";

const app = document.getElementById("app");

const nickname = state("");

const heading = element("h1").text("Bomberman DOM");

const input = element("input").attr("placeholder", "Enter your nickname");

const button = element("button")
  .text("Join Game")
  .on("click", () => {
    const name = input.node.value.trim();

    if (!name) return;

    nickname.set(name);
    router.navigate("/lobby");
  });

const screen = element("main").mount(app);

const router = createRouter({
  "/": () => {
    screen.clear();
    screen.children(heading, input, button);
  },

  "/lobby": () => {
    screen.clear();
    screen.child(element("h2").text(`Welcome, ${nickname.get()}!`));
  },
});

router.start();

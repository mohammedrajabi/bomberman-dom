import { element } from "../../framework/index.js";

// Master Lin, the tutorial mentor. Every server step has one or more pages of
// his dialogue; story steps play as a scene over the arena, while practical
// steps keep him in the sidebar so the whole arena stays playable. Each page
// has an announcer clip (voice) generated from tools/voice/lines.json.
// {move}, {bomb} and {detonate} become the player's own key bindings.
export const mentor = { name: "Master Lin", title: "Bomb sage" };

const page = (voice, text) => ({ voice, text });
export const tutorialScript = {
  welcome: { pages: [
    page("tut-welcome-1", "Ah, a new face in my training hall! Welcome. I am Master Lin."),
    page("tut-welcome-2", "For sixty years I have studied the art of the bomb. Today, I will pass it on to you."),
    page("tut-welcome-3", "Listen well, young one, and the arena will learn your name. Shall we begin?"),
  ] },
  move: { goal: "Walk to the glowing tile.", pages: [
    page("tut-move", "First, the feet. A warrior who cannot move is only a target. Use {move} and walk to the glowing tile."),
  ] },
  bomb: { goal: "Destroy a crate, then take cover.", pages: [
    page("tut-bomb", "Now, the bomb. Stand beside the crates and press {bomb}. Then run, and hide around a corner!"),
  ] },
  rules: { pages: [
    page("tut-rules-1", "Remember this: fire has no friends. Your own flames will burn you too."),
    page("tut-rules-2", "Each hit costs a life, and you shimmer for a moment while you recover. Lose every life, and your match is over."),
    page("tut-rules-3", "One blast can set off another bomb, a chain reaction. And crates sometimes hide treasures. Come, let me show you."),
  ] },
  powerups: { goal: "Collect all eight power-ups.", pages: [
    page("tut-powerups", "These treasures make a warrior stronger. Collect all eight, and I will tell you what each one does."),
  ] },
  detonate: { goal: "Drop a bomb, step away, press {detonate}.", pages: [
    page("tut-detonate", "The Detonator! Drop a bomb with {bomb}, step away, then press {detonate}. The fire waits for your command."),
  ] },
  "sudden-intro": { pages: [
    page("tut-sudden-intro-1", "Every match lasts two and a half minutes. Patience is good, but time is not your friend."),
    page("tut-sudden-intro-2", "When one minute remains, sudden death begins. The walls close in from the edges. Watch closely!"),
  ] },
  sudden: { goal: "Stay in the middle while the walls fall.", pages: [
    page("tut-sudden", "Stay in the middle! The flashing tiles show where the walls will fall."),
  ] },
  victory: { goal: "Defeat the training dummy.", pages: [
    page("tut-victory", "Your final test. Only the last warrior standing wins. Defeat my training dummy!"),
  ] },
  complete: { pages: [
    page("tut-complete", "Wonderful! You have learned everything I can teach. Go now, the arena awaits you."),
  ] },
};

export const tutorialPowerups = {
  bomb: page("tut-up-bomb", "Bomb Up! Now you can carry one more bomb."),
  flame: page("tut-up-flame", "Flame Up! Your fire reaches one tile further."),
  speed: page("tut-up-speed", "Speed Up! Swift feet win battles."),
  "extra-life": page("tut-up-extra-life", "An extra life. Treasure it."),
  "bomb-push": page("tut-up-bomb-push", "Bomb Push! Walk into a bomb to kick it away."),
  "bomb-pass": page("tut-up-bomb-pass", "Bomb Pass! Bombs can no longer block your path."),
  "block-pass": page("tut-up-block-pass", "Block Pass! Walk through crates like a ghost."),
  detonator: page("tut-up-detonator", "The Detonator! Your bombs now wait for {detonate}."),
};

export const tutorialPraise = [
  page("tut-praise-1", "Well done!"),
  page("tut-praise-2", "Excellent!"),
  page("tut-praise-3", "Very good, young one!"),
];

export const tutorialClips = [
  ...Object.values(tutorialScript).flatMap((step) => step.pages.map((p) => p.voice)),
  ...Object.values(tutorialPowerups).map((p) => p.voice),
  ...tutorialPraise.map((p) => p.voice),
];

const fill = (text, keys) => text.replace(/\{(\w+)\}/g, (_, name) => keys[name] ?? name);
// Story steps (read, then Continue) and the ending play as a scene.
export const sceneStep = (state) => state.wait === "continue" || state.wait === "finish";
const typeDelay = 45;
// Seconds a clip lasts when the real length is unknown; the voice reads
// about ten characters a second.
const estimateLength = (line) => 0.6 + line.text.length / 10;

export function tutorialGuide({ onNext, onArena, onMode = () => {}, onClick = () => {}, speak = () => {}, keys = () => ({}),
  reducedMotion = () => false, schedule = setTimeout, cancel = clearTimeout,
  lineLength = estimateLength, now = () => Date.now() }) {
  const portrait = element("div").class("mentor-portrait").attr("aria-hidden", true).children(
    element("img").class("mentor-face").attr("src", "/assets/sprites/mentor.svg").attr("alt", "").attr("width", 96).attr("height", 96),
    element("img").class("mentor-mouth").attr("src", "/assets/sprites/mentor-talk.svg").attr("alt", "").attr("width", 96).attr("height", 96),
  );
  const counter = element("span").class("mentor-step");
  const bar = element("i");
  const text = element("p").class("mentor-text").attr("aria-hidden", true);
  // Screen readers get each page once, not every typed letter.
  const spoken = element("p").class("sr-only").attr("role", "status");
  const goal = element("p").class("mentor-goal");
  const next = element("button").attr("type", "button").class("mentor-next").text("Next").on("click", () => { advance(); onClick(); });
  const arena = element("button").attr("type", "button").text("Enter arena").on("click", () => onArena());
  const root = element("section")
    .class("mentor")
    .attr("aria-label", `${mentor.name}, tutorial guide`)
    .attr("hidden", true)
    .children(
      portrait,
      element("div").class("mentor-box").children(
        element("p").class("mentor-name").children(element("strong").text(mentor.name), element("span").text(mentor.title)),
        text, spoken, goal,
        element("div").class("mentor-progress").attr("aria-hidden", true).child(bar),
        element("div").class("mentor-actions").children(counter, next, arena),
      ),
    );
  let current, pages = [], index = 0, full = "", shown = 0, timer, mode;
  // A power-up explanation is heard to the end: praise is skipped and the
  // next lesson's first page waits until busyUntil.
  let busyUntil = 0, waiting;

  function type(line) {
    cancel(timer);
    full = fill(line.text, keys());
    spoken.text(`${mentor.name}: ${full}`);
    speak(line.voice);
    root.attr("data-talking", true);
    if (reducedMotion()) return finishTyping();
    shown = 0;
    const tick = () => {
      shown = Math.min(full.length, shown + 1);
      text.text(full.slice(0, shown));
      if (shown < full.length) timer = schedule(tick, full[shown - 1] === "," || full[shown - 1] === "." ? typeDelay * 6 : typeDelay);
      else finishTyping();
    };
    tick();
  }
  function finishTyping() {
    cancel(timer);
    shown = full.length;
    text.text(full);
    root.attr("data-talking", false);
  }
  const typing = () => shown < full.length;
  function refreshButtons() {
    const finish = current?.wait === "finish";
    const story = current?.wait === "continue" && !current.done;
    next.attr("hidden", !story && !(index < pages.length - 1)).text(index < pages.length - 1 ? "Next" : "Continue");
    arena.attr("hidden", !finish || index < pages.length - 1);
  }
  // Next finishes the typing first, then turns the page, then continues.
  function advance() {
    if (!current) return;
    if (typing()) return finishTyping();
    if (index < pages.length - 1) {
      index++;
      type(pages[index]);
      refreshButtons();
    } else if (current.wait === "continue" && !current.done) onNext();
  }
  function setMode(value) {
    if (mode === value) return;
    mode = value;
    root.attr("data-mode", value);
    onMode(value);
  }

  return {
    root,
    // Shows a server step. Story pages restart only when the step changes.
    show(state) {
      const fresh = state.id !== current?.id;
      current = state;
      const script = tutorialScript[state.id] ?? { pages: [page("", state.id)] };
      root.attr("hidden", false).attr("data-step", state.id).attr("data-done", !!state.done);
      setMode(sceneStep(state) ? "scene" : "card");
      counter.text(state.wait === "finish" ? "Training done" : `Lesson ${state.index + 1} of ${state.total - 1}`);
      bar.attr("style", `transform: scaleX(${(state.index + (state.done || state.wait === "finish" ? 1 : 0)) / (state.total - 1)})`);
      const objective = script.goal ? fill(script.goal, keys()) : "";
      goal.attr("hidden", !objective).text(state.goal ? `${objective} ${state.progress} / ${state.goal}` : objective);
      if (fresh) {
        cancel(waiting);
        pages = script.pages;
        index = 0;
        const remaining = busyUntil - now();
        if (remaining > 0) waiting = schedule(() => type(pages[0]), remaining);
        else type(pages[0]);
      } else if (state.done && !sceneStep(state) && now() >= busyUntil) {
        this.say(tutorialPraise[state.index % tutorialPraise.length]);
      }
      refreshButtons();
      return fresh;
    },
    // A one-off line in the current bubble: power-up notes and praise.
    say(line) {
      if (line) type(line);
    },
    collected(type) {
      const line = tutorialPowerups[type];
      if (!line) return;
      this.say(line);
      const said = now();
      busyUntil = said + estimateLength(line) * 1000;
      // The real clip length replaces the estimate once it is known.
      Promise.resolve(lineLength(line)).then((seconds) => {
        if (seconds > 0 && full === fill(line.text, keys())) busyUntil = said + seconds * 1000;
      }, () => {});
    },
    advance,
    get mode() { return mode; },
    get canAdvance() { return !!current && (typing() || index < pages.length - 1 || current.wait === "continue" && !current.done); },
    reset() {
      cancel(timer);
      cancel(waiting);
      busyUntil = 0;
      current = undefined;
      full = "";
      shown = 0;
      mode = undefined;
      root.attr("hidden", true).attr("data-talking", false);
    },
  };
}

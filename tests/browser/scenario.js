const { gameScreen } = await import("/src/screens/game.js");
const { chatPanel } = await import("/src/components/chat.js");
const screen = gameScreen({ send: () => true, onLeave: () => {} });
const chat = chatPanel(() => {});
document.querySelector("main").append(screen.root.node);
screen.sidebar.child(chat.root);
let serial = 0;
window.measure = async (scene) => {
  const advanced = scene === "advanced";
  const players = ["red", "blue", "green", "yellow"].map((skinId, i) => ({
    id: String(i),
    skinId,
    nickname: "Runner " + i,
    x: 1.5,
    y: 1.5 + i * 2,
    connected: true,
    lives: 3,
    speed: 3,
    bombCapacity: 2,
    flameRange: 3,
    direction: "right",
    inputDirection: "right",
    processedSequence: 0,
    ...(advanced ? {bombPush:true,bombPass:true,blockPass:true,detonator:true,lifeSequence:0} : {}),
  }));
  if (scene === "spectator")
    Object.assign(players[0], { lives: 0, eliminated: true });
  const tiles = Array(195).fill("empty");
  const blocks = Array.from({ length: 4 }, (_, i) => ({ x: 3 + 2*i, y: 8 }));
  for (const b of blocks) tiles[b.y * 15 + b.x] = "block";
  const state = {
    id: scene,
    matchId: scene,
    mapId: "forest",
    status: "playing",
    players,
    arena: { tiles, columns: 15, rows: 13 },
    tick: 0,
    stateSequence: 0,
    eventSequence: 0,
    serverTime: Date.now(),
    activePlayers: 4,
    mapRevision: 0,
    bombs: [],
    flames: [],
    powerups: [],
    destroyedBlocks: [],
    upgradeLimits: { bomb: 5, flame: 6, speed: 5 },
  };
  const combat = ["combat", "spectator", "resume", "advanced"].includes(scene);
  if (combat)
    state.powerups = Array.from({ length: 18 }, (_, i) => ({
      id: "p" + i,
      x: 1 + (i % 12),
      y: 10 + Math.floor(i / 12),
      type: (advanced ? ["bomb","flame","speed","bomb-push","bomb-pass","block-pass","detonator","extra-life"] : ["bomb","flame","speed"])[i % (advanced ? 8 : 3)],
    }));
  screen.start(state, "0");
  screen.setActive(true, true);
  let writes = 0;
  const obs = new MutationObserver((records) => (writes += records.length));
  obs.observe(document.querySelector("main"), {
    subtree: true,
    childList: true,
    attributes: true,
    characterData: true,
  });
  const intervals = [];
  const begun = performance.now();
  let last;
  function emit(event,data) {
    const sequence=++state.eventSequence;
    if (scene!=="resume" || state.tick<24 || state.tick>36)
      screen.event({matchId:scene,serverTime:state.serverTime,sequence,event,data});
  }
  const timer = setInterval(() => {
    const t = ++state.tick;
    state.stateSequence++;
    state.serverTime += 50;
    if (scene !== "idle")
      players.forEach((p, i) => {
        if (!p.eliminated)
          Object.assign(p, {
            x: 1.5 + Math.abs(((t + i * 4) % 60) - 30) * 0.15,
            moving: true,
            direction: (t + i * 4) % 60 < 30 ? "left" : "right",
          });
      });
    if (combat && t % 20 === 1) {
      state.bombs = Array.from({ length: 4 }, (_, i) => ({
        id: "b" + t + i,
        x: 3 + i * 2,
        y: 6,
        reach: [2, 2, 2, 2],
        explodeAt: state.serverTime + 550 + i * 150,
        manual:advanced,
      }));
      for (const bomb of state.bombs) emit("bomb.placed",bomb);
    }
    if (advanced && state.bombs.length && [4,7,10].includes(t%20)) {
      for(const bomb of state.bombs) {
        bomb.x += t%20===7 ? -1 : 1;
        emit("bomb.pushed",bomb);
      }
    }
    if (combat && t % 20 === 12) {
      state.flames = state.bombs.map((b) => ({
        id: "f" + b.id,
        bombId: b.id,
        expiresAt:state.serverTime+350,
        tiles: [
          { x: b.x, y: b.y },
          ...[-1, 1].flatMap((d) =>
            [1, 2].flatMap((n) => [
              { x: b.x + d * n, y: b.y },
              { x: b.x, y: b.y + d * n },
            ]),
          ),
        ],
      }));
      for (const flame of state.flames) emit("bomb.exploded",flame);
      state.bombs = [];
      if (state.mapRevision < blocks.length) {
        for (const block of blocks) {
          emit("block.destroyed",block);
          state.destroyedBlocks.push(block);
          tiles[block.y*15+block.x]="empty";
        }
        state.mapRevision = state.destroyedBlocks.length;
      }
    }
    if (t % 20 === 19) state.flames = [];
    if (scene === "chat" && t % 5 === 0)
      chat.append({
        id: String(++serial),
        nickname: "Runner",
        text: "Meet at the east wall",
        timestamp: Date.now(),
      });
    if (scene === "resume" && t === 24) screen.setActive(true, false);
    else if (scene === "resume" && t === 36) {
      chat.history(
        Array.from({ length: 50 }, (_, i) => ({
          id: "history" + i,
          nickname: "Runner",
          text: "Chat history entry " + i,
          timestamp: Date.now(),
        })),
      );
      screen.start(state, "0");
      screen.setActive(true, true);
    } else if (scene !== "resume" || t < 24 || t > 36)
      screen.snapshot(structuredClone(state));
  }, 50);
  await new Promise((resolve) => {
    function frame(now) {
      if (last !== undefined) intervals.push(now - last);
      last = now;
      if (now - begun >= 8200) resolve();
      else requestAnimationFrame(frame);
    }
    requestAnimationFrame(frame);
  });
  clearInterval(timer);
  obs.disconnect();
  screen.setActive(false, false);
  intervals.sort((a, b) => a - b);
  const pct = (q) => +intervals[Math.floor(intervals.length * q)].toFixed(1);
  return {
    fps: +(
      (intervals.length * 1000) /
      intervals.reduce((a, b) => a + b, 0)
    ).toFixed(1),
    median: pct(0.5),
    p95: pct(0.95),
    slowPct: +(
      (100 * intervals.filter((t) => t > 25).length) /
      intervals.length
    ).toFixed(1),
    writes,
  };
};

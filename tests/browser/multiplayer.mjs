import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";
import { openBrowser } from "./chrome.mjs";
import { checkWalking } from "./walking.mjs";
import { readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const browser = await openBrowser();
const errors = [];
browser.listeners.add((msg) => {
  if (msg.method === "Runtime.exceptionThrown")
    errors.push(msg.params.exceptionDetails.exception?.description);
});
async function until(page, condition, ms = 6000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await page.evaluate(condition)) return;
    await delay(80);
  }
  throw Error(
    "Timed out waiting for " +
      condition +
      " · " +
      (await page.evaluate("document.body.innerText.slice(0,500)")),
  );
}
function button(page, text) {
  return page.evaluate(
    '[...document.querySelectorAll("button")].find(b=>b.textContent===' +
      JSON.stringify(text) +
      " && b.offsetWidth && !b.disabled)?.click()",
  );
}
async function inspectSettings(page, name) {
  await page.command("Page.bringToFront");
  await until(page,"qa.fpsFrames.size===1");
  assert.ok(await page.evaluate('document.querySelectorAll(".game-fps").length===1 && !!document.querySelector(".game-fps").closest(".masthead")'),"FPS in shared header on "+name);
  await button(page,"⚙ Settings");
  const header=await page.evaluate('document.querySelector(".masthead").getBoundingClientRect().toJSON()');
  await page.evaluate('document.querySelector(".game-settings fieldset:last-of-type input").click()');
  assert.deepEqual(await page.evaluate('document.querySelector(".masthead").getBoundingClientRect().toJSON()'),header);
  assert.equal(await page.evaluate('document.querySelector(".game-fps").dataset.visible'),await page.evaluate('String(document.querySelector(".game-settings fieldset:last-of-type input").checked)'));
  await page.evaluate('document.querySelector(".game-settings fieldset:last-of-type input").click()');
  if(await page.evaluate('document.querySelector(".game-settings fieldset:last-of-type input").checked'))
    await until(page,'/^[0-9]+ FPS$/.test(document.querySelector(".game-fps").textContent)');
  assert.ok(await page.evaluate(`(()=>{
    const dialog=document.querySelector(".game-settings"), trigger=document.querySelector('[aria-label="Game settings"]');
    const r=dialog.getBoundingClientRect(), b=trigger.getBoundingClientRect();
    return dialog.open && document.querySelectorAll(".game-settings").length===1 &&
      document.querySelectorAll('[aria-label="Game settings"]').length===1 &&
      !document.querySelector(".audio-settings") && trigger.closest(".masthead") &&
      b.width>0 && r.x>=0 && r.right<=innerWidth+1 && r.bottom<=innerHeight+1;
  })()`), "Global settings on "+name);
  if (process.env.ARENA_SCREENSHOTS === "1") {
    const {data}=await page.command("Page.captureScreenshot",{format:"png"});
    const path=join(tmpdir(),"bomberman-settings-"+name+".png");
    writeFileSync(path,Buffer.from(data,"base64"));
    console.log("Settings screenshot",path);
  }
  await button(page,"Close");
}
async function key(page, key, down = true) {
  await page.evaluate(
    "window.dispatchEvent(new KeyboardEvent(" +
      JSON.stringify(down ? "keydown" : "keyup") +
      ",{key:" +
      JSON.stringify(key) +
      ",bubbles:true,cancelable:true}))",
  );
}
const instrumentation = `
window.qa={frames:new Set(), fpsFrames:new Set(), loops:new Set(), loopStarts:0, starts:0, sends:0, events:{}, damage:{}, sockets:0, networkMs:[]};
const NativeSocket=window.WebSocket;
window.WebSocket=class extends NativeSocket {
  constructor(...args) { super(...args); qa.socket=this;qa.sockets++;
    this.addEventListener("message", e=>{
      const {type,payload}=JSON.parse(e.data);
      if(type==="session.accepted") qa.playerId=payload.playerId;
      if(type==="game.started") {qa.starts++;qa.match=payload;qa.snapshot=payload;qa.damage={}}
      if(type==="game.snapshot") qa.snapshot=payload;
      if(type==="lobby.state") qa.lobby=payload;
      if(type==="game.event") qa.events[payload.event]=(qa.events[payload.event]??0)+1;
      if(type==="game.event" && payload.event==="player.damaged") qa.damage[payload.data.playerId]=(qa.damage[payload.data.playerId]??0)+1;
    });
  }
  send(raw){ if(JSON.parse(raw).type.startsWith("game.")) qa.sends++;return super.send(raw); }
  set onmessage(fn) { super.onmessage=fn && ((e)=>{
    const start=performance.now();fn.call(this,e);
    if(qa.networkMs.length<4096) qa.networkMs.push(performance.now()-start);
  }); }
};
const raf=requestAnimationFrame.bind(window), cancel=cancelAnimationFrame.bind(window);
qa.intervals=[]; let previous;
document.addEventListener("visibilitychange",()=>{previous=undefined});
window.requestAnimationFrame=fn=>{
  const id=raf(t=>{
    qa.fpsFrames.delete(id);
    if(qa.frames.delete(id) && !document.hidden){
      if(previous!==undefined) qa.intervals.push(t-previous);
      previous=t;
    }
    fn(t);
  });
  if(fn.name==="render") qa.frames.add(id);
  if(fn.name==="measureFrame") qa.fpsFrames.add(id);
  return id;
};
window.cancelAnimationFrame=id=>{qa.fpsFrames.delete(id);if(qa.frames.delete(id)) previous=undefined;cancel(id)};
for(const method of ["start","stop"]){
  const native=AudioBufferSourceNode.prototype[method];
  AudioBufferSourceNode.prototype[method]=function(...args){
    if(this.loop){
      if(method==="start"){qa.loops.add(this);qa.loopStarts++;}
      else qa.loops.delete(this);
    }
    return native.apply(this,args);
  };
}`;
try {
  const pages = [];
  for (let i = 0; i < 4; i++) {
    const p = await browser.page();
    pages.push(p);
    await p.command("Runtime.enable");
    await p.command("Page.addScriptToEvaluateOnNewDocument", {
      source: instrumentation,
    });
    await p.navigate(process.argv[2]);
    await until(p, 'document.body.innerText.includes("Connected")');
    if(i===0) await inspectSettings(p,"menu");
    assert.equal(await p.evaluate("qa.loopStarts"), 0);
    await p.command("Page.bringToFront");
    const point = await p.evaluate(
      '(()=>{const r=document.querySelector(".cabinet button").getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})()',
    );
    await p.command("Input.dispatchMouseEvent", {
      type: "mousePressed",
      button: "left",
      clickCount: 1,
      ...point,
    });
    await p.command("Input.dispatchMouseEvent", {
      type: "mouseReleased",
      button: "left",
      clickCount: 1,
      ...point,
    });
    await until(p, "qa.loopStarts >= 1");
    if(i===0) {
      await inspectSettings(p,"nickname");
      await p.command("Emulation.setDeviceMetricsOverride",{width:390,height:750,deviceScaleFactor:1,mobile:false});
      await inspectSettings(p,"narrow");
      await p.command("Emulation.setDeviceMetricsOverride",{width:1280,height:720,deviceScaleFactor:1,mobile:false});
    }
    await p.evaluate(
      'document.querySelector("#join-nickname").value="Runner' +
        i +
        '";document.querySelectorAll(".registration .skin-card")[' +
        i +
        '].click();document.querySelector(".registration form").requestSubmit()',
    );
    await until(p, '!document.querySelector(".lobby-grid").hidden');
    if (i === 0) {
      // Equal, screen-fit panels: four seats and a pinned footer, nothing below the fold.
      assert.deepEqual(JSON.parse(await p.evaluate(`JSON.stringify({
        heights:new Set([...document.querySelector(".lobby-grid").children].map(n=>Math.round(n.getBoundingClientRect().height))).size,
        seats:document.querySelectorAll(".players .player-row").length,
        open:document.querySelectorAll(".players .seat-empty").length,
        fits:document.documentElement.scrollHeight<=innerHeight,
        modes:document.querySelector(".mode-picker").getBoundingClientRect().bottom<=innerHeight})`)),
        { heights: 1, seats: 4, open: 3, fits: true, modes: true });
      // The profile editor is a dialog that closes once the server accepts the change.
      for (const name of ["Ace0", "Runner0"]) {
        await button(p, "Change nickname or skin");
        await until(p, 'document.querySelector(".profile-dialog").open');
        await p.evaluate(`document.querySelector("#profile-nickname").value="${name}";document.querySelector(".profile-dialog form").requestSubmit()`);
        await until(p, `!document.querySelector(".profile-dialog").open && document.querySelector(".players").textContent.includes("${name} (you)")`);
      }
      // The leader picks the arena from the map picker dialog.
      await button(p, "Choose map");
      await until(p, 'document.querySelector(".map-dialog").open');
      await button(p, "Frost");
      await until(p, '!document.querySelector(".map-dialog").open && document.querySelector(".map-current h3").textContent==="Frost"');
      await inspectSettings(p,"lobby");
    }
  }
  const [a, b, c, d] = pages;
  // Co-Op with four humans seats Relay as a fifth card: every figure shrinks
  // to fit the stage, keeps its shape, and none is clipped.
  await a.command("Page.bringToFront");
  await a.evaluate('document.querySelector("[data-mode=coop]").click()');
  await until(a, 'document.querySelectorAll(".players .player-row").length===5');
  assert.ok(await a.evaluate(`(()=>{
    const stage=document.querySelector(".stage-floor").getBoundingClientRect();
    const figures=[...document.querySelectorAll(".players .player-row")].map(r=>r.querySelector(".character").getBoundingClientRect());
    return figures.every((r,i)=>r.left>=stage.left && r.right<=stage.right && Math.abs(r.width/r.height-.75)<.03 && (!i || r.left>=figures[i-1].right));
  })()`), "Five lobby seats fit the stage without clipping or overlap");
  await a.evaluate('document.querySelector("[data-mode=ffa]").click()');
  await until(a, 'document.querySelectorAll(".players .player-row").length===4');
  await a.evaluate(
    'const input=document.querySelector("#chat-message");input.value="East wall";input.form.requestSubmit();input.blur()',
  );
  await Promise.all(
    pages.map((p) =>
      until(
        p,
        'document.querySelector(".chat-log").textContent.includes("East wall")',
      ),
    ),
  );
  const samples = [];
  await button(a,"⚙ Settings");
  await a.evaluate("qa.settingsPanel=document.querySelector('.game-settings')");
  for (let round = 1; round <= 3; round++) {
    await Promise.all(
      pages.map((p) =>
        until(
          p,
          "qa.starts >= " +
            round +
            ' && document.querySelector(".multiplayer").dataset.playing==="true" && qa.frames.size===1',
          35000,
        ),
      ),
    );
    // Play starts after the 3-2-1 count-in: wait for the first simulated tick.
    await Promise.all(pages.map((p) => until(p, "qa.snapshot.matchId===qa.match.id && qa.snapshot.tick > 0", 10000)));
    const match = await a.evaluate("qa.match.id");
    for (const p of pages) {
      await p.command("Page.bringToFront");
      await until(p, "qa.loops.size===1");
      assert.equal(await p.evaluate("qa.match.id"), match);
      assert.equal(await p.evaluate("qa.match.mapId"), "frost");
    }
    const self = await a.evaluate(
      'document.querySelector(".game-actor[data-self=true]").dataset.playerId',
    );
    if (round === 1) {
      await a.command("Page.bringToFront");
      assert.equal(await a.evaluate("qa.settingsPanel===document.querySelector('.game-settings') && qa.settingsPanel.open"),true);
      await key(a,"d");
      await button(a,"⚙ Settings");
      assert.equal(await a.evaluate('document.querySelector(".game-settings").open'),true);
      const blockedSends=await a.evaluate("qa.sends");
      await key(a,"w"); await key(a," "); await key(a," ",false);
      assert.equal(await a.evaluate("qa.sends"),blockedSends);
      assert.equal(await a.evaluate("qa.frames.size"),1);
      const tick=await a.evaluate("qa.snapshot.tick");
      await until(a,"qa.snapshot.tick > "+tick);
      const beforeFPS=await a.evaluate('(()=>{const r=document.querySelector(".game-arena").getBoundingClientRect();return [r.x,r.y,r.width,r.height]})()');
      await a.evaluate('const panel=document.querySelector(".game-settings");const fps=panel.querySelector("fieldset:last-of-type input");if(!fps.checked)fps.click();panel.querySelector(".binding-button").click();panel.dispatchEvent(new KeyboardEvent("keydown",{key:"s",bubbles:true,cancelable:true}))');
      assert.ok(await a.evaluate('document.querySelector(".settings-feedback").textContent.includes("already assigned")'));
      await a.evaluate('document.querySelector(".game-settings").dispatchEvent(new KeyboardEvent("keydown",{key:"i",bubbles:true,cancelable:true}))');
      assert.equal(await a.evaluate('document.querySelector(".binding-button").textContent'),"I");
      await until(a,'/^[0-9]+ FPS$/.test(document.querySelector(".game-fps").textContent)');
      assert.equal(await a.evaluate('getComputedStyle(document.querySelector(".game-fps")).visibility'),"visible");
      assert.equal(await a.evaluate('document.querySelector(".game-arena").contains(document.querySelector(".game-fps"))'),false);
      await a.evaluate('document.querySelector(".game-settings fieldset:last-of-type input").click()');
      assert.equal(await a.evaluate('getComputedStyle(document.querySelector(".game-fps")).visibility'),"hidden");
      assert.deepEqual(await a.evaluate('(()=>{const r=document.querySelector(".game-arena").getBoundingClientRect();return [r.x,r.y,r.width,r.height]})()'),beforeFPS);
      await a.evaluate('document.querySelector(".game-settings").dispatchEvent(new KeyboardEvent("keydown",{key:"Escape",bubbles:true,cancelable:true}))');
      assert.equal(await a.evaluate('document.querySelector(".game-settings").open'),false);
      await key(a,"i"); await key(a,"i",false);
      assert.ok(await a.evaluate("qa.sends")>blockedSends);
      await button(a,"⚙ Settings");
      await button(a,"Reset controls");
      await button(a,"Close");
      await inspectSettings(a,"gameplay");
      console.log("Settings passed key capture, conflicts, input blocking, Escape, reset and FPS without arena layout shift.");
    }
    assert.equal(await a.evaluate('document.querySelector(".game-settings").open'), false);
    await checkWalking(a, "FFA match " + round);
    for (const [width, height] of [
      [1024, 768],
      [1366, 768],
      [1280, 720],
    ]) {
      await a.command("Emulation.setDeviceMetricsOverride", {
        width,
        height,
        deviceScaleFactor: 1,
        mobile: false,
      });
      assert.ok(
        await a.evaluate(
          '[".game-arena",".game-controls","#chat-message"].every(s=>{const r=document.querySelector(s).getBoundingClientRect();return r.width>0&&r.left>=0&&r.top>=0&&r.right<=innerWidth+1&&r.bottom<=innerHeight+1})',
        ),
        "Game fits " + width + "x" + height,
      );
    }
    const xpos =
      "qa.snapshot.players.find(p=>p.id===" + JSON.stringify(self) + ").x";
    const original = await a.evaluate(xpos);
    const inward=["d","a","a","d"];
    await Promise.all(pages.map((p,i)=>key(p,inward[i])));
    await delay(220);
    await Promise.all(pages.map((p,i)=>key(p,inward[i],false)));
    await until(b, xpos + " > " + (original + 0.1));
    await until(d,'qa.snapshot.players.every(p=>Math.abs(p.x-qa.match.players.find(start=>start.id===p.id).x)>.1)');
    if (round === 1) {
      const before = await a.evaluate("qa.sends");
      await a.evaluate('qa.socket.close(4000,"QA disconnect")');
      await until(
        a,
        'document.querySelector(".game-layout").dataset.online==="false"',
      );
      await key(a, " ");
      await key(a, " ", false);
      assert.equal(await a.evaluate("qa.sends"), before);
      assert.equal(await a.evaluate("qa.frames.size"), 0);
      await until(
        a,
        'qa.starts===2 && qa.frames.size===1 && document.body.innerText.includes("Reconnected")',
      );
      assert.equal(
        await a.evaluate(
          'document.querySelector(".game-actor[data-self=true]").dataset.playerId',
        ),
        self,
      );
      assert.equal(await a.evaluate("qa.match.id"), match);
      assert.equal(await a.evaluate("qa.sockets"), 2);
    }
    // Damage events stay reliable if optional drops add lives or a Detonator.
    async function damageWave(group) {
      const counts=await Promise.all(group.map(p=>p.evaluate("qa.damage[qa.playerId]??0")));
      for(const p of group) {await key(p," ");await key(p," ",false);}
      await delay(1300); // Let respawn protection expire before manual triggers.
      for(const p of group) {
        if(await p.evaluate("qa.snapshot.players.find(p=>p.id===qa.playerId).detonator")) {
          await key(p,"e");await key(p,"e",false);
        }
      }
      await Promise.all(group.map((p,i)=>until(p,"(qa.damage[qa.playerId]??0)>"+counts[i])));
    }
    for(let wave=0;wave<2;wave++) await damageWave([a,b,c]);
    for(let wave=0;wave<8 && !(await a.evaluate("qa.snapshot.players.find(p=>p.id===qa.playerId).eliminated"));wave++)
      await damageWave([a]);
    await until(a, '!document.querySelector(".spectator-notice").hidden');
    const tick = await a.evaluate("qa.snapshot.tick");
    await until(a, "qa.snapshot.tick > " + tick);
    for(let wave=0;wave<8;wave++){
      const active=[];
      for(const p of [b,c]) if(!(await p.evaluate("qa.snapshot.players.find(p=>p.id===qa.playerId).eliminated"))) active.push(p);
      if(!active.length) break;
      await damageWave(active);
    }
    for (const p of pages) {
      await p.command("Page.bringToFront");
      await until(p, '!document.querySelector(".results-layout").hidden');
      assert.equal(await p.evaluate('document.querySelectorAll(".lineup-player").length'),4);
      assert.equal(await p.evaluate('document.querySelectorAll(".lineup-player[data-self=true] .lineup-you").length'),1);
      assert.equal(await p.evaluate('document.querySelectorAll(".lineup-crown").length'),1);
      assert.deepEqual(await p.evaluate('[...document.querySelectorAll(".lineup-avatar img")].map(n=>n.src.split("/").pop())'),
        ["red.svg","blue.svg","green.svg","yellow.svg"]);
      await p.evaluate('qa.lineupCard=document.querySelector(".lineup-player");qa.lineupOther=document.querySelectorAll(".lineup-player")[3]');
      assert.ok(await p.evaluate('[...document.querySelectorAll(".result-actions button,.rematch-countdown")].every(n=>{const r=n.getBoundingClientRect();return r.top>=0&&r.bottom<=innerHeight})'),
        "Rematch decision controls visible without scrolling");
      assert.equal(
        await p.evaluate(
          'document.querySelector(".results-layout h1").textContent',
        ),
        p === d ? "You win!" : "You lose",
      );
      assert.equal(await p.evaluate("qa.frames.size"), 0);
      await until(p, "qa.loops.size===1");
      assert.equal(
        await p.evaluate(
          'document.querySelectorAll(".standings tbody tr").length',
        ),
        4,
      );
    }
    if(round===1) await inspectSettings(a,"results");
    if(round===1 && process.env.ARENA_RESULTS_SCREENSHOT==="1") {
      const {data}=await a.command("Page.captureScreenshot",{format:"png"});
      const path=join(tmpdir(),"bomberman-rematch-results.png");
      writeFileSync(path,Buffer.from(data,"base64"));
      console.log("Results screenshot",path);
    }
    const voteDeadline=await a.evaluate("qa.lobby.rematchDeadline");
    for(const p of pages) assert.equal(await p.evaluate("qa.lobby.rematchDeadline"),voteDeadline);
    assert.equal(voteDeadline,await a.evaluate("qa.lobby.result.endedAt+22200"));
    if(round===1) {
      await button(a,"Play Again");
      await Promise.all(pages.map(p=>until(p,'document.querySelector(".rematch-votes").textContent.includes("1 / 4")')));
      for(const p of pages) {
        assert.equal(await p.evaluate('document.querySelector(".lineup-player").dataset.ready'),"true");
        assert.equal(await p.evaluate('document.querySelector(".lineup-player")===qa.lineupCard'),true);
      }
      await button(a,"✓ Play Again");
      await until(a,'document.querySelector(".rematch-votes").textContent.includes("0 / 4")');
      await Promise.all(pages.map(p=>until(p,'document.querySelector(".lineup-player").dataset.ready==="false"')));
      for (const p of pages) await button(p,"Play Again");
      await until(a,'!document.querySelector(".lobby-grid").hidden');
      await inspectSettings(a,"returned-lobby");
    } else if (round === 2) {
      for (const p of pages) await button(p,"Play Again");
      await until(a,'!document.querySelector(".lobby-grid").hidden');
    } else {
      await button(a,"Exit");
      await Promise.all([b,c,d].map(p=>until(p,'document.querySelectorAll(".lineup-player").length===3')));
      for(const p of [b,c,d]) assert.equal(await p.evaluate('document.querySelectorAll(".lineup-player")[2]===qa.lineupOther'),true);
      await button(b,"Exit");
      await Promise.all([c,d].map(p=>until(p,'document.querySelectorAll(".lineup-player").length===2')));
      await button(c,"Exit");
      for (const [i,p] of pages.entries()) {
        await until(p,'!document.querySelector(".registration").hidden');
        assert.equal(await p.evaluate('document.querySelector("#join-nickname").value'),"Runner"+i);
        assert.ok((await p.evaluate('document.querySelector(".registration .skin-card[aria-pressed=true] img").src')).endsWith(["red","blue","green","yellow"][i]+".svg"));
      }
      await inspectSettings(a,"home-after-exit");
    }
    assert.equal(
      await a.evaluate(
        'document.querySelectorAll(".game-actor,.arena-tile,.combat-flame").length',
      ),
      0,
    );
    await a.command("HeapProfiler.collectGarbage");
    const heap = await a.command("Runtime.getHeapUsage");
    samples.push({
      round,
      heapMB: +(heap.usedSize / 1048576).toFixed(2),
      ...(await a.command("Memory.getDOMCounters")),
      liveNodes: await a.evaluate('document.getElementsByTagName("*").length'),
    });
  }
  assert.deepEqual(errors, []);
  console.log("Foreground gameplay frames",await d.evaluate(`(()=>{
    const times=qa.intervals.sort((a,b)=>a-b),n=times.length;
    return {frames:n,fps:+(n*1000/times.reduce((a,b)=>a+b,0)).toFixed(1),
      median:times[Math.floor(n*.5)],p95:times[Math.floor(n*.95)],slowPct:+(100*times.filter(x=>x>25).length/n).toFixed(1)};
  })()`));
  assert.ok(samples.at(-1).jsEventListeners <= samples[0].jsEventListeners,
    "listeners do not accumulate across rounds");
  console.log("Round DOM samples", JSON.stringify(samples));
  // The page's own elements must stay flat from round to round.
  assert.ok(samples.at(-1).liveNodes < samples[0].liveNodes + 32, "page DOM grows across rounds");
  // getDOMCounters also counts SVG sprite documents held by the image cache;
  // round 2 caches a few more (about 70 nodes each), once. A leak grows every
  // round, so compare from round 2, after that warm-up.
  assert.ok(samples.at(-1).nodes < samples[1].nodes + 64, "retained round DOM");
  console.log(
    "App WebSocket message handling (ms)",
    await a.evaluate(
      "(()=>{const a=qa.networkMs.sort((a,b)=>a-b);return {messages:a.length,median:a[Math.floor(a.length/2)],p95:a[Math.floor(a.length*.95)]}})()",
    ),
  );
  console.log(
    "Four Chrome clients passed three rounds, automatic resume, spectator, chat, audio and cleanup.",
    JSON.stringify(samples),
  );
  // Each client independently renders the same Go-generated block drop and collection.
  const replay = readFileSync(0, "utf8")
    .trim()
    .split(/\r?\n/)
    .map((s) => JSON.parse(s));
  assert.equal(replay[1].powerups.length, 1);
  assert.equal(replay[2].powerups.length, 0);
  for (const [index, p] of [a, b].entries()) {
    const hud = await p.evaluate(`(async()=>{
      const {gameScreen}=await import("/src/screens/game.js");
      const [start,drop,pickup]=${JSON.stringify(replay)};
      const screen=gameScreen({send:()=>true,onLeave:()=>{}});
      screen.root.mount(document.body);screen.start(start,start.players[${index}].id);
      screen.setActive(true,true);screen.snapshot(drop);
      if(screen.root.node.querySelectorAll("[data-item-id]").length!==1) throw Error("Missing dropped item");
      screen.snapshot(pickup);
      if(screen.root.node.querySelector("[data-item-id]")) throw Error("Pickup retained");
      const hud=screen.root.node.querySelector(".upgrade-count").getAttribute("aria-label");
      screen.reset();screen.root.remove();return hud;
    })()`);
    const player = replay[2].players[0];
    assert.equal(
      hud,
      `Bomb capacity ${player.bombCapacity} of 5, flame range ${player.flameRange} of 6, speed ${player.speed} of 5 tiles per second`,
    );
  }
  console.log("Two Chrome clients synchronized a seeded Go power-up replay.");
} finally {
  await browser.close();
}

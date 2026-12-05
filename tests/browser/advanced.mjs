import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";
import { openBrowser } from "./chrome.mjs";
import { checkWalking } from "./walking.mjs";

const browser = await openBrowser(),
  pages = [],
  errors = [];
browser.listeners.add((msg) => {
  if (msg.method === "Runtime.exceptionThrown")
    errors.push(msg.params.exceptionDetails.exception?.description);
});
async function until(page, expression, ms = 6000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await page.evaluate(expression)) return;
    await delay(40);
  }
  throw Error(
    "Timed out: " +
      expression +
      " " +
      (await page.evaluate("document.body.innerText.slice(0,250)")),
  );
}
async function all(expression, ms) {
  await Promise.all(pages.map((p) => until(p, expression, ms)));
}
async function key(page, value, down = true) {
  await page.evaluate(
    "window.dispatchEvent(new KeyboardEvent(" +
      JSON.stringify(down ? "keydown" : "keyup") +
      ",{key:" +
      JSON.stringify(value) +
      ",bubbles:true,cancelable:true}))",
  );
}
async function press(page, value) {
  await key(page, value);
  await key(page, value, false);
}
async function hold(page, value, ms) {
  await key(page, value);
  await delay(ms);
  await key(page, value, false);
}
async function phase(name) {
  const old = await pages[0].evaluate("qa.state.matchId");
  const response = await fetch(process.argv[2] + "/qa/phase", {
    method: "POST",
    body: JSON.stringify(name),
  });
  assert.equal(response.status, 200);
  await all("qa.state.matchId!==" + JSON.stringify(old));
}
try {
  for (let i = 0; i < 4; i++) {
    const page = await browser.page();
    pages.push(page);
    await page.command("Runtime.enable");
    await page.command("Page.addScriptToEvaluateOnNewDocument", {
      source: `
   window.qa={events:{},starts:0};
   const Socket=WebSocket;
   window.WebSocket=class extends Socket {
    constructor(...args){super(...args);qa.socket=this;this.addEventListener("message",e=>{
     const {type,payload}=JSON.parse(e.data);
     if(type==="game.started"){qa.state=payload;qa.starts++;qa.events={}}
     if(type==="game.snapshot")qa.state=payload;
     if(type==="game.event"){
      qa.events[payload.event]=(qa.events[payload.event]??0)+1;
      if(payload.event==="bomb.pushed" && qa.disconnectOnPush){
       qa.disconnectOnPush=false;
       setTimeout(()=>qa.socket.close(4000,"QA resume during push"),0);
      }
     }
    })}
   };
  `,
    });
    await page.navigate(process.argv[2]);
    await until(
      page,
      'qa.state && document.querySelector(".multiplayer").dataset.playing==="true"',
    );
  }
  const [a, b, spectator] = pages;
  await a.command("Page.bringToFront");
  await a.command("Performance.enable");
  const beforeMetrics = Object.fromEntries(
    (await a.command("Performance.getMetrics")).metrics.map((m) => [
      m.name,
      m.value,
    ]),
  );
  await a.evaluate(
    "qa.intervals=[];qa.measuring=true;let last;function measure(now){if(last!==undefined&&!document.hidden)qa.intervals.push(now-last);last=document.hidden?undefined:now;if(qa.measuring)requestAnimationFrame(measure)}requestAnimationFrame(measure)",
  );
  await phase("drop");
  await press(a, " ");
  await all('qa.state.powerups.some(i=>i.type==="bomb-push")');
  await all('!!document.querySelector("[data-kind=bomb-push][data-item-id]")');
  await delay(450);
  await hold(a, "a", 400);
  await all("qa.state.players[0].bombPush && !qa.state.powerups.length");
  console.log(
    "Advanced drop after block destruction and collection synchronized.",
  );

  await phase("push");
  await all("qa.state.players[0].bombPush && qa.state.players[1].detonator");
  await press(b, " ");
  await all("qa.state.bombs.length===1 && qa.state.bombs[0].manual");
  for (const p of pages)
    await p.evaluate(
      'qa.bombNode=document.querySelector(".combat-bomb");qa.beforePush=qa.state',
    );
  await hold(b, "w", 350);
  const resumes = await a.evaluate("qa.starts");
  await a.evaluate("qa.disconnectOnPush=true");
  await key(a, "d");
  await all("qa.state.bombs[0]?.x===5");
  await key(a, "d", false);
  await until(
    a,
    "qa.starts>" + resumes +
      ' && document.querySelector(".game-layout").dataset.online==="true"',
  );
  for (const p of pages.slice(1))
    assert.equal(
      await p.evaluate('document.querySelector(".combat-bomb")===qa.bombNode'),
      true,
    );
  await a.evaluate('qa.bombNode=document.querySelector(".combat-bomb")');
  for (const p of pages) {
    const style = await p.evaluate('qa.bombNode.getAttribute("style")');
    await p.evaluate(
      'qa.socket.dispatchEvent(new MessageEvent("message",{data:JSON.stringify({type:"game.snapshot",payload:qa.beforePush})}))',
    );
    assert.equal(await p.evaluate('qa.bombNode.getAttribute("style")'), style);
    assert.equal(
      await p.evaluate(
        'document.querySelectorAll(".arena-tile")[47].classList.contains("blast-warning")',
      ),
      false,
    );
    assert.equal(
      await p.evaluate(
        'document.querySelectorAll(".arena-tile")[52].classList.contains("blast-warning")',
      ),
      true,
    );
  }
  await delay(150);
  for (const p of pages) {
    const x = await p.evaluate(
      '(()=>{const arena=document.querySelector(".game-arena"),tile=document.querySelector(".arena-tile").getBoundingClientRect();return (qa.bombNode.getBoundingClientRect().left-arena.getBoundingClientRect().left)/tile.width})()',
    );
    assert.ok(
      Math.abs(x - 5) < 0.02,
      "sliding bomb aligned to authoritative tile",
    );
  }
  assert.equal(
    await spectator.evaluate(
      'document.querySelector(".spectator-notice").hidden',
    ),
    false,
  );
  assert.equal(
    await a.evaluate(
      'document.querySelectorAll(".game-hud article")[0].querySelector(".ability-icons img").alt',
    ),
    "Bomb Push",
  );
  assert.equal(
    await a.evaluate(
      "qa.state.players[0].bombPush && qa.state.bombs[0]?.x===5",
    ),
    true,
  );
  await press(b, "e");
  await all(
    '!qa.state.bombs.length && qa.events["bomb.detonated"]===1 && qa.events["bomb.exploded"]===1',
  );
  console.log(
    "Bomb Push, remote/spectator rendering, reconnection and E detonation synchronized.",
  );

  await phase("bomb-pass");
  await all("qa.state.players[0].bombPass");
  await hold(a, "d", 700);
  await all("qa.state.players[0].x>5.3");
  await phase("block-pass");
  await all("qa.state.players[0].blockPass");
  await hold(a, "d", 900);
  await all("qa.state.players[0].x>=5.499999 && qa.state.players[0].x<=5.500001");
  assert.equal(
    await a.evaluate(
      'document.querySelectorAll(".arena-tile")[49].classList.contains("tile-block")',
    ),
    true,
  );
  console.log("Bomb Pass and Block Pass preserve wall collision.");

  await phase("life");
  await all("qa.state.players[0].lives===4");
  await all(
    'document.querySelector(".game-hud .life-count").textContent==="Lives: 4 / 5"',
  );

  await phase("detonate");
  await all("qa.state.players[0].detonator");
  await press(a, " ");
  await all("qa.state.bombs.length===1");
  await hold(a, "d", 350);
  await press(a, " ");
  await all("qa.state.bombs.length===2");
  // Detonator bombs keep the normal two-second fuse; E sets off the oldest early.
  // bomb.detonated is only sent for an E trigger, never for a fuse explosion.
  await press(a, "e");
  await all('!qa.state.bombs.length && qa.events["bomb.detonated"]===1 && qa.events["bomb.exploded"]===2');
  console.log(
    "Extra Life HUD, early detonation and manual chain reactions verified.",
  );

  await phase("speed");
  await all("qa.state.players[0].speed > 3 && !qa.state.powerups.length");
  await press(a, " ");
  await all("qa.state.players[0].lifeSequence === 1 && !qa.state.players[0].respawning");
  await all("qa.state.players[0].speed > 3");
  await checkWalking(a, "speed pickup retained after respawn");

  await phase("reset");
  await all(
    "qa.state.players.every(p=>p.lives===3&&!p.bombPush&&!p.bombPass&&!p.blockPass&&!p.detonator) && !qa.state.bombs.length && !qa.state.powerups.length",
  );
  await all('!document.querySelector(".ability-icons img")');
  assert.deepEqual(errors, []);
  const timing = await a.evaluate(
    "(()=>{qa.measuring=false;const times=qa.intervals.sort((a,b)=>a-b),n=times.length;return {frames:n,fps:+(n*1000/times.reduce((a,b)=>a+b,0)).toFixed(1),median:times[Math.floor(n*.5)],p95:times[Math.floor(n*.95)]}})()",
  );
  const afterMetrics = Object.fromEntries(
    (await a.command("Performance.getMetrics")).metrics.map((m) => [
      m.name,
      m.value,
    ]),
  );
  console.log("Advanced browser timing", {
    ...timing,
    layouts: afterMetrics.LayoutCount - beforeMetrics.LayoutCount,
    style: afterMetrics.RecalcStyleCount - beforeMetrics.RecalcStyleCount,
    mainMs: Math.round(
      1000 * (afterMetrics.TaskDuration - beforeMetrics.TaskDuration),
    ),
    heapMB: +(afterMetrics.JSHeapUsedSize / 1048576).toFixed(2),
  });
  console.log(
    "Four Chrome clients passed all advanced ability phases and reset. No console exceptions.",
  );
} finally {
  await browser.close();
}

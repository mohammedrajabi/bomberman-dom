import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFile, writeFile } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";
import { openBrowser } from "./chrome.mjs";

const root = new URL("../../frontend/", import.meta.url);
const server = createServer(async (req, res) => {
  try {
    const path = new URL(req.url, "http://localhost").pathname.slice(1);
    const file = new URL(path, root);
    if (!file.href.startsWith(root.href)) throw Error();
    const type = { js: "text/javascript", css: "text/css", svg: "image/svg+xml" }[path.split(".").pop()];
    const body = path ? await readFile(file) :
      '<!doctype html><link rel="stylesheet" href="/css/main.css"><link rel="stylesheet" href="/css/game.css"><link rel="stylesheet" href="/css/combat.css"><main class="multiplayer" data-playing="true"><header class="masthead"><span>BOMBERMAN-DOM</span><span>Connected · Settings</span></header></main>';
    res.writeHead(200, { "Content-Type": type || "text/html" }).end(body);
  } catch { res.writeHead(404).end(); }
});
await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
let browser;
try {
  browser = await openBrowser();
  const page = await browser.page();
  await page.navigate("http://127.0.0.1:" + server.address().port);
  await page.evaluate(`(async()=>{
    const {gameScreen}=await import('/src/screens/game.js');
    const {chatPanel}=await import('/src/components/chat.js');
    window.game=gameScreen({send:()=>true,onLeave(){}});
    document.querySelector('main').append(game.root.node);
    game.sidebar.child(chatPanel(()=>{}).root);
    window.state={id:'one',matchId:'one',mapId:'forest',serverTime:100,tick:0,stateSequence:0,eventSequence:0,
      status:'playing',activePlayers:4,maxLives:5,arena:{tiles:Array(195).fill('empty'),columns:15,rows:13},
      players:['red','blue','green','yellow'].map((skinId,i)=>({id:String(i),nickname:'Player '+i,skinId,x:1.5+i*2,y:1.5,
      connected:true,lives:3,speed:3,bombCapacity:1,flameRange:2,direction:'down',processedSequence:0})),
      upgradeLimits:{bomb:5,flame:6,speed:5},bombs:[],flames:[],powerups:[]};
    window.seq=0;
    window.collect=(type='bomb',playerId='0')=>{const e={matchId:state.id,sequence:++seq,event:'powerup.collected',
      serverTime:100,data:{id:'item'+seq,type,playerId,bombCapacity:2,flameRange:3,speed:3.5,lives:4}};game.event(e);return e;};
    game.start(state,'0');game.setActive(true,true);
  })()`);
  const count = () => page.evaluate('document.querySelectorAll(".powerup-notification-card").length');
  await page.evaluate("collect('speed','1')");
  assert.equal(await count(), 0);
  await page.evaluate("window.first=collect();game.event(first);game.snapshot({...state,tick:1,stateSequence:1,eventSequence:seq});");
  assert.equal(await count(), 1);
  await delay(1100);
  await page.evaluate("collect();collect('block-pass')");
  assert.equal(await count(), 3);
  const before = await page.evaluate('JSON.stringify(document.querySelector(".game-arena").getBoundingClientRect().toJSON())');
  await delay(250);
  const scales = await page.evaluate('[...document.querySelectorAll(".powerup-notification-progress")].map(n=>new DOMMatrix(getComputedStyle(n).transform).a)');
  assert.ok(scales[0] < scales[1] && scales[1] > .85 && scales[0] > .6);
  const timing = await page.evaluate(`new Promise(resolve=>{
    const times=[];let last;const begun=performance.now();state.stateSequence=1;
    const timer=setInterval(()=>{state.players.forEach((p,i)=>p.x=2.5+Math.sin(performance.now()/800+i));
      game.snapshot({...state,stateSequence:++state.stateSequence,tick:++state.tick,eventSequence:seq,serverTime:Date.now()});},50);
    function sample(now){if(last!==undefined)times.push(now-last);last=now;
      if(now-begun<4000)requestAnimationFrame(sample);else{clearInterval(timer);times.sort((a,b)=>a-b);
        resolve({fps:+(times.length*1000/times.reduce((a,b)=>a+b,0)).toFixed(1),p95:times[Math.floor(times.length*.95)]});}}
    requestAnimationFrame(sample);
  })`);
  console.log("Four moving players with stacked countdown cards", timing);
  assert.equal(await count(), 2);
  assert.equal(await page.evaluate('JSON.stringify(document.querySelector(".game-arena").getBoundingClientRect().toJSON())'), before);
  await delay(250);
  assert.equal(await page.evaluate('new DOMMatrix(getComputedStyle(document.querySelector(".powerup-notification-slot")).transform).m42'), 0);
  await delay(800);
  assert.equal(await count(), 0);

  for (const [width, height] of [[1366,768],[1280,720],[1024,768],[800,800],[600,900]]) {
    await page.command("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor:1, mobile:false });
    await page.evaluate("for(const type of ['bomb','flame','speed','bomb-push','bomb-pass','block-pass','detonator','extra-life'])collect(type)");
    await delay(250);
    const layout = await page.evaluate(`(()=>{
      const a=document.querySelector('.game-arena').getBoundingClientRect(),r=document.querySelector('.powerup-notifications').getBoundingClientRect();
      // The rail sits beside the arena on wide screens and below it on narrow ones.
      return {left:a.left,right:a.right,bottom:a.bottom,apart:a.right<=r.left||a.left>=r.right||a.bottom<=r.top||a.top>=r.bottom,
        clipped:[...document.querySelectorAll('.powerup-notification-card')].some(c=>{const p=c.querySelector('p');return p.getBoundingClientRect().bottom>c.getBoundingClientRect().bottom-3})};
    })()`);
    assert.ok(layout.apart && layout.left >= 0 && layout.right <= width && layout.bottom <= height, JSON.stringify({width,...layout}));
    assert.equal(layout.clipped, false, "card text fits at " + width);
    if (process.env.NOTIFICATION_SCREENSHOT && width===1280) {
      const shot=await page.command("Page.captureScreenshot", {format:"png"});
      await writeFile(process.env.NOTIFICATION_SCREENSHOT,Buffer.from(shot.data,"base64"));
    }
    await page.evaluate("game.setActive(false,true);game.setActive(true,true)");
    assert.equal(await count(), 0);
  }
  await page.command("Emulation.setEmulatedMedia", {features:[{name:"prefers-reduced-motion",value:"reduce"}]});
  await page.evaluate("collect('extra-life')");
  assert.equal(await page.evaluate('getComputedStyle(document.querySelector(".powerup-notification-card")).animationName'), "none");
  assert.equal(await page.evaluate('getComputedStyle(document.querySelector(".powerup-notification-progress")).animationName'), "powerup-notice-countdown");
  await page.evaluate("state={...state,id:'two',matchId:'two',eventSequence:seq};game.start(state,'0')");
  assert.equal(await count(), 0);
  await page.evaluate("collect('flame')");
  assert.equal(await count(), 1);
  await page.evaluate("game.reset()");
  await delay(5300);
  assert.equal(await count(), 0);
  console.log("Passed notification event deduplication/local filtering, repeated pickups, independent expiry/progress, animated restacking, cleanup, reduced motion and five viewport layouts.");
} finally {
  try { await browser?.close(); } finally { server.close(); }
}

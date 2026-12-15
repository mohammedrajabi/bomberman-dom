import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";
import { openBrowser } from "./chrome.mjs";
import { checkWalking } from "./walking.mjs";
const [url,mode]=process.argv.slice(2);
const browser=await openBrowser();
async function until(page, expression, timeout=18000){
 const end=Date.now()+timeout;
 while(Date.now()<end){if(await page.evaluate(expression))return;await delay(80)}
 throw Error(expression+" timed out: "+await page.evaluate("document.body.innerText"));
}
try {
 const pages=[];
 for(let i=0;i<(mode==="solo"?1:3);i++){
  const page=await browser.page(); pages.push(page);
  await page.command("Page.addScriptToEvaluateOnNewDocument",{source:`window.WebSocket=class extends WebSocket{
   constructor(...args){super(...args);this.addEventListener("message", e=>{
    const {type,payload}=JSON.parse(e.data);
    if(type==="game.started")window.started=payload;
    if(type==="game.snapshot")window.snap=payload;
    if(type==="game.ended")window.outcome=payload;
   })}
  }`});
  await page.navigate(url);
  await until(page,'document.body.innerText.includes("Connected")');
  await page.evaluate('document.querySelector(".cabinet button").click()');
  await page.evaluate(`document.querySelector("#join-nickname").value="Runner${i}";document.querySelectorAll(".registration .skin-card")[${i}].click();document.querySelector(".registration form").requestSubmit()`);
  await until(page,'!document.querySelector(".lobby-grid").hidden');
  if(i===0){
   await page.evaluate(`document.querySelector('.mode-choices button[data-mode="${mode}"]').click()`);
   await until(page,'!document.querySelector(".mode-settings").hidden');
   // The contenders seat the AI rival; Solo leaves no open seats, Co-Op waits for teammates.
   await until(page,'!!document.querySelector(".players .seat-ai")');
   assert.equal(await page.evaluate('document.querySelectorAll(".players .seat-empty").length'),mode==="solo"?0:2);
   assert.equal(await page.evaluate('document.querySelector(".players").textContent.includes("Waiting for player")'),false);
  }
 }
 const lead=pages[0];
 // Regression: the Start button once sat below the fold of a scrolling panel.
 // The lineup lobby fits the screen: seats on the stage, Start in the side column.
 assert.deepEqual(await lead.evaluate(`(()=>{
   const side=document.querySelector(".lobby-side"),start=document.querySelector(".lobby-start");
   return [document.documentElement.scrollHeight<=innerHeight,side.scrollHeight<=side.clientHeight+1,
     !start.hidden===(${JSON.stringify(mode)}==="solo"),start.hidden||start.getBoundingClientRect().bottom<=innerHeight,
     document.querySelectorAll(".players .seat-figure").length===document.querySelectorAll(".players .player-row").length];
 })()`),[true,true,true,true,true],"lobby fits with Start in view");
 if(mode==="solo")await lead.evaluate('document.querySelector(".lobby-start").click()');
 await Promise.all(pages.map(p=>until(p,'window.snap?.players.some(p=>p.ai)')));
 const initial=await lead.evaluate("started");
 assert.equal(initial.mode,mode);assert.equal(initial.players.length,pages.length+1);
 for(const p of pages)assert.equal(await p.evaluate("started.id"),initial.id);
 await lead.command("Page.bringToFront");
 await checkWalking(lead, mode + " first match");
 async function sample(){
   return lead.evaluate(`new Promise(resolve=>{
     const frames=[];let last,total=0;
     function frame(t){
       if(last!==undefined){frames.push(t-last);total+=t-last}last=t;
       if(total<8200){requestAnimationFrame(frame);return}
       frames.sort((a,b)=>a-b);
       resolve({fps:+(1000*frames.length/total).toFixed(1),p95:frames[Math.floor(frames.length*.95)]});
     }
     requestAnimationFrame(frame);
   })`);
 }
 console.log(mode,"foreground timing",await sample());
 if(mode==="coop"){
   // Keep the same server and three participants; isolate the cost of running
   // two additional live browser renderers on the measurement machine.
   for(const p of pages.slice(1))await p.command("Page.setWebLifecycleState",{state:"frozen"});
   try{console.log("coop foreground, other two pages frozen",await sample())}
   finally{for(const p of pages.slice(1))await p.command("Page.setWebLifecycleState",{state:"active"})}
 }
 await until(lead,'snap.players.find(p=>p.ai).stats.bombsPlaced>0',25000);
 assert.ok(await lead.evaluate('snap.players.find(p=>p.ai).processedSequence>0'));
 await lead.navigate(url);await until(lead,'window.snap?.players.some(p=>p.ai)');
 assert.equal(await lead.evaluate("started.id"),initial.id);
 assert.ok(await lead.evaluate('document.querySelector(".actor-sprite[data-skin=relay]")!==null'));
 // Self damage is legal for each teammate. Complete the match and return together.
 for(let wave=0;wave<8 && !await lead.evaluate("!!window.outcome");wave++){
  for(const p of pages)await p.evaluate('for(const key of [" ","e"])for(const type of ["keydown","keyup"])window.dispatchEvent(new KeyboardEvent(type,{key,bubbles:true}))');
  await delay(2350);
 }
 for(const p of pages){
  await until(p,'!!window.outcome');
  assert.equal(await p.evaluate("outcome.matchId"),initial.id);
  // The arena stays up under a verdict so the deciding blast is seen, then
  // results. A background tab plays it once shown, so bring each tab forward.
  await p.command("Page.bringToFront");
  const finale=await p.evaluate('[!document.querySelector(".match-finale").hidden,!document.querySelector(".game-layout").hidden,document.querySelector(".match-finale").textContent]');
  if(finale[1])assert.ok(finale[0]&&/wins!|Draw!/.test(finale[2]),"verdict shown over the arena: "+finale);
  await until(p,'!document.querySelector(".results-panel").closest("[hidden]") && document.querySelector(".results-panel").innerText.includes("Return to Lobby")');
  await p.evaluate('document.querySelector(".result-actions button").click()');
 }
 for(const p of pages)await until(p,'!document.querySelector(".lobby-grid").hidden');
 if(mode==="solo")await lead.evaluate('document.querySelector(".lobby-start").click()');
 for(const p of pages) {
  await until(p,"window.started.id!=="+JSON.stringify(initial.id));
  assert.ok(await p.evaluate("started.players.every(p=>p.lives===3 && !p.detonator && !p.bombPush && p.stats.bombsPlaced===0) && !started.bombs.length"));
 }
 // Play starts after the 3-2-1 count-in; the first snapshot arrives at GO.
 await until(lead,'window.snap?.matchId===started.id');
 await checkWalking(lead, mode + " second match");
 console.log(mode,"Second match has a new ID, three lives and fresh statistics");
 console.log(mode,"AI moved and bombed, refresh restored match, synchronized result and lobby return passed");
}finally{await browser.close();}

import assert from "node:assert/strict";
import {setTimeout as delay} from "node:timers/promises";
import {openBrowser} from "./chrome.mjs";
const url=process.argv[2], browser=await openBrowser();
async function until(page,expr){
 const end=Date.now()+10000;
 while(Date.now()<end){if(await page.evaluate(expr))return;await delay(50)}
 throw Error(expr+" timed out: "+await page.evaluate("document.body.innerText"));
}
try{
 const pages=[];
 for(let i=0;i<2;i++){
  const p=await browser.page();pages.push(p);
  await p.command("Page.addScriptToEvaluateOnNewDocument",{source:`window.WebSocket=class extends WebSocket{
   constructor(...args){super(...args);this.addEventListener("message",e=>{const {type,payload}=JSON.parse(e.data);
    if(type==="game.started"){window.result=null;window.state=payload;window.events=[]}
    if(type==="game.snapshot")window.state=payload;
    if(type==="game.ended")window.result=payload;
    if(type==="game.event")events.push(payload);
   })}}`});
  await p.navigate(url);await until(p,'window.state?.mode==="coop"');
 }
 const [lead]=pages;
 await lead.evaluate('for(const type of ["keydown","keyup"])window.dispatchEvent(new KeyboardEvent(type,{key:" ",bubbles:true}))');
 for(const p of pages){
  await until(p,'window.result?.winningSide==="humans"');
  const rows=await p.evaluate("result.standings");
  assert.equal(rows.find(x=>x.id==="0").lives,2);
  assert.equal(rows.find(x=>x.id==="1").lives,3);
  assert.ok(await p.evaluate('document.querySelector(".results-layout").innerText.includes("Human team wins")'));
 }
 const r=await fetch(url+"/qa/phase",{method:"POST",body:JSON.stringify("ai-retaliation")});assert.ok(r.ok);
 for(const p of pages){
  await until(p,'window.result?.winningSide==="ai"');
  assert.ok(await p.evaluate('events.some(e=>e.event==="powerup.collected" && e.data.type==="detonator") && events.some(e=>e.event==="bomb.detonated")'));
  assert.ok(await p.evaluate('document.querySelector(".results-layout").innerText.includes("AI wins")'));
 }
 console.log("Two-human co-op: friendly fire, self damage, human victory, AI pickup/manual detonation, escape and AI victory synchronized.");
}finally{await browser.close()}

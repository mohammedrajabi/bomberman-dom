import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { runInNewContext } from "node:vm";
import { state } from "../frontend/framework/state.js";
import { createFrameMeter } from "../frontend/src/game/frame-meter.js";

test("frame meter measures elapsed presentation time, updates once per second and resets", () => {
  const meter=createFrameMeter();
  assert.equal(meter.sample(0),undefined);
  for(let i=1;i<60;i++) assert.equal(meter.sample(i*1000/60),undefined);
  const sample=meter.sample(1000);
  assert.equal(sample.fps,60);
  assert.ok(sample.p95>=16.6 && sample.p95<=16.8);
  assert.equal(meter.sample(1016),sample);
  meter.reset();
  assert.equal(meter.sample(5000),undefined);
  for(let i=1;i<=30;i++) meter.sample(5000+i*1000/30);
  assert.equal(meter.sample(6000).fps,30);
});

test("global counter has one loop, refreshes visibility immediately, and cleans up on suspension", async () => {
  const frames=new Map(), attrs=new Map(), writes=[];
  let id=0;
  const preferences={showFPS:true};
  const builder={
    class(){return this;},attr(k,v){attrs.set(k,v);return this;},
    bindText(value){value.subscribe(text=>writes.push(text));return this;},
  };
  const context={state,createFrameMeter,element:()=>builder};
  const source=await readFile(new URL("../frontend/src/components/fps-counter.js",import.meta.url),"utf8");
  runInNewContext(source.replace(/^import .*;\r?\n/gm,"").replace("export function","function"),context);
  const counter=context.fpsCounter(preferences,{
    request(fn){frames.set(++id,fn);return id;},
    cancel(id){frames.delete(id);},
  });
  function frame(time) {
    const [id,callback]=frames.entries().next().value;
    frames.delete(id);callback(time);
  }
  counter.refresh();counter.start();counter.start();
  assert.equal(frames.size,1);
  frame(0);
  for(let i=1;i<=60;i++) frame(i*1000/60);
  assert.equal(counter.stats.fps,60);
  assert.equal(writes.at(-1),"60 FPS");
  const count=writes.length;
  frame(1016);assert.equal(writes.length,count);
  preferences.showFPS=false;counter.refresh();
  assert.equal(attrs.get("data-visible"),false);
  preferences.showFPS=true;counter.refresh();
  assert.equal(attrs.get("data-visible"),true);
  assert.equal(writes.at(-1),"60 FPS");
  counter.stop();counter.stop();
  assert.equal(frames.size,0);
  assert.equal(counter.stats,undefined);
  counter.start();counter.start();assert.equal(frames.size,1);
  frame(9000);assert.equal(counter.stats,undefined);
  counter.stop();assert.equal(frames.size,0);
});

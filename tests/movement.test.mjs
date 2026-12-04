import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { advanceMovement } from "../frontend/src/game/movement.js";
import { createPredictor } from "../frontend/src/game/prediction.js";
import { createTimeline } from "../frontend/src/game/interpolation.js";

const near = (a, b) => assert.ok(Math.abs(a-b) < 1e-7, `${a} != ${b}`);
function arena() {
  return { columns:15, rows:13, tiles:Array.from({length:195}, (_,i) =>
    i%15 === 0 || i%15 === 14 || i<15 || i>=180 ? "wall" : "empty") };
}
function state(tick = 0, changes = {}) {
  return { matchId:"m", tick, stateSequence:tick+1, serverTime:1000+tick*50,
    mapRevision:0, bombs:[], destroyedBlocks:[], arena:arena(),
    players:[{id:"0", x:3.5, y:3.5, direction:"down", inputDirection:"down",
      inputMoving:false, connected:true, speed:3, sequence:0, processedSequence:0,
      inputReceivedAt:0, travelDirection:"", ...changes}] };
}
const fixtures = JSON.parse(readFileSync(new URL("./fixtures/movement.json", import.meta.url)));
for (const f of fixtures) test(`shared movement: ${f.name}`, () => {
  const world = { arena:arena(), bombs:f.bomb ? [{...f.bomb}] : [] };
  for (const [x,y] of f.solids ?? []) world.arena.tiles[y*15+x] = "block";
  const p = {id:"0", x:f.x, y:f.y, speed:f.speed, travelDirection:f.travel,
    connected:true, inputMoving:true, bombPass:f.bombPass, blockPass:f.blockPass};
  for (const [direction,ms] of f.steps) {
    p.inputDirection = direction; advanceMovement(p, ms, world);
  }
  near(p.x,f.want[0]); near(p.y,f.want[1]);
});

test("prediction starts on the next frame and preserves a 10ms tap", () => {
  const p=createPredictor(); p.reset(state(),"0",0);
  p.input({sequence:1,direction:"right",moving:true},10);
  near(p.sample(16).x,3.518);
  p.input({sequence:2,direction:"right",moving:false},20);
  near(p.sample(100).x,3.53);
  assert.equal(p.sample(100).moving,false);
});
test("late corner turn faces the alignment step, then the new lane", () => {
  const initial = state(0, {x: 3.74, travelDirection: "right"});
  initial.arena.tiles[2 * 15 + 4] = "wall";
  const predictor = createPredictor();
  predictor.reset(initial, "0", 0);
  predictor.input({sequence: 1, direction: "up", moving: true}, 0);
  const aligning = predictor.sample(30);
  assert.ok(aligning.x < 3.74 && aligning.y === 3.5);
  assert.equal(aligning.strideDirection, "left");
  assert.equal(aligning.travelDirection, "right");
  const turned = predictor.sample(120);
  near(turned.x, 3.5);
  assert.ok(turned.y < 3.5);
  assert.equal(turned.strideDirection, "up");
});

test("a render on the snapshot boundary retains the confirmed stride until release", () => {
  const predictor = createPredictor();
  predictor.reset(state(), "0", 0);
  predictor.accept(state(1, {x: 3.4, moving: true, inputMoving: true,
    travelDirection: "right", inputDirection: "up"}), 50);
  for (const frame of [49, 50]) {
    assert.equal(predictor.sample(frame).moving, true);
    assert.equal(predictor.sample(frame).strideDirection, "left");
  }
  predictor.input({sequence: 1, direction: "up", moving: false}, 50);
  assert.equal(predictor.sample(50).moving, false);
});
test("accepted is not processed; reconciliation replays durations once", () => {
  const p=createPredictor();p.reset(state(),"0",0);
  p.input({sequence:1,direction:"right",moving:true},10);
  p.accept({...state(0,{sequence:1}),stateSequence:2},20);
  assert.equal(p.diagnostics().pending,1);
  p.accept({...state(1,{x:3.62,sequence:1,processedSequence:1,inputReceivedAt:1010,inputDirection:"right",inputMoving:true,travelDirection:"right"}),stateSequence:3},50);
  near(p.sample(1000).x,4.37); // bounded to 250ms beyond the 50ms authoritative boundary
  assert.equal(p.diagnostics().pending,0);
  const next={...state(2,{x:3.77,sequence:1,processedSequence:1,inputReceivedAt:1010,inputDirection:"right",inputMoving:true,travelDirection:"right"}),stateSequence:4};
  p.accept(next,100);
  near(p.sample(10000).x,4.52);
});
test("steady delayed snapshots do not duplicate already simulated movement", () => {
  const p=createPredictor();p.reset(state(),"0",0);
  p.input({sequence:1,direction:"right",moving:true},0);
  for(let tick=1;tick<=10;tick++) {
    const s=state(tick,{x:3.5+tick*.15,sequence:1,processedSequence:1,inputReceivedAt:1000,inputDirection:"right",inputMoving:true,travelDirection:"right"});
    p.accept(s,tick*50+40);
    near(p.sample(tick*50+40).x,3.5+(tick*50+40)*.003);
  }
});
test("same-tick combat changes rebase; stale snapshots, death and reset are safe", () => {
  const p=createPredictor();p.reset(state(),"0",0);
  p.input({sequence:1,direction:"right",moving:true},0);
  const blocked={...state(0),stateSequence:2,bombs:[{id:"b",x:4,y:3,ownerId:"other",ownerPassage:true}]};
  assert.equal(p.accept(blocked,20),true);
  assert.ok(p.sample(200).x<=3.5+1e-8);
  assert.equal(p.accept(state(),30),false);
  p.accept({...state(1,{x:3.6,eliminated:true}),stateSequence:3},50);
  near(p.sample(500).x,3.6);
  p.clear();assert.equal(p.sample(600),undefined);
  p.reset({...state(),matchId:"new"},"0",700);near(p.sample(800).x,3.5);
});
test("effective speed and destroyed-map revision rebase without old-world replay", () => {
  const p=createPredictor();p.reset(state(),"0",0);
  const s={...state(1,{speed:6,inputMoving:true,inputDirection:"right"}),mapRevision:1,destroyedBlocks:[{x:4,y:3}]};
  p.accept(s,50);near(p.sample(100).x,3.8);
  p.rejected();near(p.sample(200).x,3.5);
});
test("large corrections snap, small safe corrections decay", () => {
  const p=createPredictor();p.reset(state(),"0",0);
  p.accept(state(1,{x:3.6}),50);
  near(p.sample(50).x,3.5);
  assert.ok(p.sample(200).x>3.58);
  p.accept(state(2,{x:6}),200);near(p.sample(200).x,6);
  assert.equal(p.diagnostics().hardCorrections,1);
});
test("remote playback is monotonic under jitter and ignores equal-time clock samples", () => {
  const a=createTimeline(),b=createTimeline();
  for(const t of [a,b]){t.reset(state(),0);for(let i=1;i<=4;i++)t.push(state(i,{x:3.5+i*.15}),i*50);}
  b.push({...state(4,{x:4.1}),stateSequence:99},300);
  for(const now of [250,270,300]) near(a.sample(now)[0].x,b.sample(now)[0].x);
  let previous=b.diagnostics().playbackTime;
  b.push({...state(5,{x:4.25}),stateSequence:100},600);
  for(let now=600;now<900;now+=16){b.sample(now);assert.ok(b.diagnostics().playbackTime>=previous);previous=b.diagnostics().playbackTime;}
  assert.ok(b.diagnostics().maxGapMs>=400);
  assert.ok(b.diagnostics().underruns>0);
  assert.equal(b.push({...state(3),stateSequence:101},900),false);
});

for (const count of [2,3,4]) for (const latency of [0,40,100])
test(`${count} clients: ${latency*2}ms RTT with ordered jittered delivery`, () => {
  for (let client=0;client<count;client++) {
    const predictor=createPredictor(), timeline=createTimeline();
    predictor.reset(state(),"0",0);timeline.reset(state(),0);
    const commands=[{sequence:1,direction:"right",moving:true,at:0},
      {sequence:2,direction:"right",moving:false,at:200}];
    const edges=commands.map((c,i)=>({...c,received:c.at+latency+(latency ? (i+client)%3*7 : 0)}));
    const world={arena:arena(),bombs:[]}, player={...state().players[0]};
    const deliveries=[];let cursor=0,edgeIndex=0,sequence=0,received=0,lastDelivery=0;
    for(let tick=1;tick<=22;tick++) {
      const time=tick*50;
      while(edgeIndex<edges.length && edges[edgeIndex].received<=time) {
        const edge=edges[edgeIndex++];advanceMovement(player,edge.received-cursor,world);
        cursor=edge.received;player.inputDirection=player.direction=edge.direction;
        player.inputMoving=edge.moving;sequence=edge.sequence;received=edge.received;
      }
      advanceMovement(player,time-cursor,world);cursor=time;
      const snapshot=state(tick,{...player,sequence,processedSequence:sequence,inputReceivedAt:1000+received});
      // TCP delivers in order, even when application callbacks are bunched.
      const at=Math.max(lastDelivery,time+latency+(latency ? (tick+client)%4*9 : 0));
      deliveries.push({at,snapshot});lastDelivery=at;
    }
    let nextInput=0,nextDelivery=0,firstMove,previousTime=-Infinity;
    for(let now=0;now<=1500;now+=1000/60) {
      while(nextInput<commands.length && commands[nextInput].at<=now) {
        const c=commands[nextInput++];predictor.input(c,c.at);
      }
      while(nextDelivery<deliveries.length && deliveries[nextDelivery].at<=now) {
        const d=deliveries[nextDelivery++];predictor.accept(d.snapshot,d.at);timeline.push(d.snapshot,d.at);
      }
      const pose=predictor.sample(now);timeline.sample(now);
      if(pose.x>3.50001) firstMove ??= now;
      assert.ok(Number.isFinite(pose.x) && pose.x<=3.5+3*.25+.01);
      assert.ok(timeline.diagnostics().playbackTime>=previousTime);
      previousTime=timeline.diagnostics().playbackTime;
    }
    assert.ok(firstMove<=1000/60+.01,"local input waited for the network");
    assert.ok(Math.abs(predictor.sample(1600).x-player.x)<.002,"did not converge after release");
    assert.equal(predictor.diagnostics().pending,0);
  }
});

test("turning alignment never exceeds a short frame's travel budget", () => {
  const world={arena:arena(),bombs:[]};
  const p={...state().players[0],x:3.62,inputMoving:true,inputDirection:"up"};
  advanceMovement(p,5,world);
  near(Math.abs(p.x-3.62)+Math.abs(p.y-3.5),.015);
});

test("world rebases retain their timing mapping until a new processed edge", () => {
  const p=createPredictor();p.reset(state(),"0",0);
  p.input({sequence:1,direction:"right",moving:true},0);
  const changes={speed:6,sequence:1,processedSequence:1,inputReceivedAt:1000,inputDirection:"right",inputMoving:true,travelDirection:"right"};
  p.accept(state(1,{...changes,x:3.65}),90);
  near(p.sample(140).x,3.95);
  p.accept(state(2,{...changes,x:3.95}),140);
  near(p.sample(140).x,3.95);
  assert.equal(p.accept({...state(3,{x:NaN}),stateSequence:99},150),false);
});

test("destroyed blocks open prediction collision; completed matches stop replay", () => {
  const initial=state();initial.arena.tiles[3*15+4]="block";
  const p=createPredictor();p.reset(initial,"0",0);
  p.input({sequence:1,direction:"right",moving:true},0);
  near(p.sample(100).x,3.5);
  p.accept({...state(2,{x:3.5,inputDirection:"right",inputMoving:true}),mapRevision:1,destroyedBlocks:[{x:4,y:3}]},100);
  near(p.sample(200).x,3.8);
  p.accept({...state(3,{x:3.85,inputDirection:"right",inputMoving:true}),mapRevision:1,status:"ended"},150);
  near(p.sample(1000).x,3.85);
  assert.equal(p.diagnostics().pending,0);
});

test("a decaying reconciliation offset cannot draw the player across a touching wall", () => {
  const initial = state(0, {x:3.4});
  initial.arena.tiles[3*15+4] = "wall";
  const predictor = createPredictor();
  predictor.reset(initial, "0", 0);
  predictor.accept(state(1, {x:3.3,inputDirection:"right",inputMoving:true}), 50);
  near(predictor.sample(50).x, 3.4); // Offset starts in open space.
  near(predictor.sample(150).x, 3.5); // Physical movement has reached the wall.
});

test("respawn discards unacknowledged motion and snaps buffered remote poses", () => {
  const first=state(0,{lives:3});
  const timeline=createTimeline(), predictor=createPredictor();
  timeline.reset(first,0); predictor.reset(first,"0",0);
  predictor.input({sequence:1,direction:"right",moving:true},0);
  timeline.push(state(1,{x:3.65,lives:3}),50);
  const spawn=state(2,{x:11.5,y:7.5,lives:2});
  timeline.push(spawn,100); predictor.accept(spawn,100);
  for(const time of [100,116,150,200]) {
    near(timeline.sample(time)[0].x,11.5);
    near(predictor.sample(time).x,11.5);
  }
  assert.equal(predictor.diagnostics().pending,0);
});

test("Extra Life keeps pending input while a life sequence change clears it", () => {
  const first=state(0,{lives:3,lifeSequence:0});
  const predictor=createPredictor(),timeline=createTimeline();
  predictor.reset(first,"0",0);timeline.reset(first,0);
  predictor.input({sequence:1,direction:"right",moving:true},10);
  const life=state(1,{lives:4,lifeSequence:0,x:3.5});
  predictor.accept(life,50);timeline.push(life,50);
  assert.equal(predictor.diagnostics().pending,1);
  assert.ok(predictor.sample(66).x>3.5);
  const respawn=state(2,{lives:3,lifeSequence:1,x:11.5,y:7.5});
  predictor.accept(respawn,100);timeline.push(respawn,100);
  assert.equal(predictor.diagnostics().pending,0);
  near(predictor.sample(120).x,11.5);
  near(timeline.sample(120)[0].x,11.5);
});

test("prediction uses new pass abilities and waits for authoritative pushes", () => {
  const first=state(0,{lives:3,bombPush:true});
  first.bombs=[{id:"b",x:4,y:3,ownerId:"other"}];
  const predictor=createPredictor();predictor.reset(first,"0",0);
  predictor.input({sequence:1,direction:"right",moving:true},0);
  near(predictor.sample(100).x,3.5);
  assert.equal(first.bombs[0].x,4);
  predictor.accept({...state(1,{bombPush:true,x:3.65}),bombs:[{...first.bombs[0],x:5}]},50);
  assert.ok(predictor.sample(100).x>3.7);
  const next={...state(2,{bombPass:true,x:3.7}),bombs:first.bombs};
  predictor.accept(next,100);
  predictor.input({sequence:2,direction:"right",moving:true},100);
  assert.ok(predictor.sample(300).x>4);
});

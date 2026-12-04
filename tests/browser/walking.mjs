import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";

// Use native key events so focus and the normal keyboard controller participate.
export async function checkWalking(page, label) {
  await page.command("Page.bringToFront");
  const actor = 'document.querySelector(".game-actor[data-self=true]")';
  async function hold(key, ms) {
    const event = { key, code: "Key" + key.toUpperCase() };
    await page.command("Input.dispatchKeyEvent", { ...event, type: "keyDown" });
    await delay(ms);
    await page.command("Input.dispatchKeyEvent", { ...event, type: "keyUp" });
  }
  await page.evaluate(`window.walkFrames=[];window.walking=true;
    requestAnimationFrame(function record(){
      if(!window.walking)return;
      const actor=${actor}, sprite=actor.querySelector(".actor-sprite");
      walkFrames.push({transform:actor.style.transform, direction:actor.dataset.direction,
        pose:actor.dataset.pose, column:getComputedStyle(sprite).backgroundPositionX});
      requestAnimationFrame(record);
    })`);
  let cornerStart, cornerEnd;
  try {
    // Just past the spawn center, Down needs to retrace a fraction of a
    // tile to clear the pillar at (2,2) before entering the vertical lane.
    await hold("d", 75);
    await delay(160);
    cornerStart = await page.evaluate("walkFrames.length");
    await hold("s", 300);
    cornerEnd = await page.evaluate("walkFrames.length");
    await hold("w", 460);
    await hold("d", 320);
    await hold("a", 460);
    await hold("s", 320);
    await hold("w", 460);
    await delay(120);
  } finally {
    await page.evaluate("window.walking=false");
  }
  const frames = await page.evaluate("walkFrames");
  const x = frame => parseFloat(frame.transform.split("(")[1]);
  const aligning = frames.slice(cornerStart, cornerEnd).filter((frame, index) =>
    x(frame) < x(frames[cornerStart + index - 1]) - 1);
  assert.ok(aligning.some(frame => frame.direction === "left" && frame.pose.startsWith("step")),
    label + " walks back to the center before turning down");
  assert.ok(aligning.every(frame => frame.direction !== "right"), label + " never faces away from alignment");
  let lost = 0;
  for (const direction of ["right", "left", "down", "up"]) {
    const stride = frames.filter(f => f.direction === direction && f.pose.startsWith("step"));
    assert.equal(new Set(stride.map(f => f.column)).size, 2, label + " stride atlas columns facing " + direction);
    // Between two consecutive steps in the same direction, a moving actor
    // must never flash its idle frame while crossing open floor.
    for (let i = 1; i + 1 < frames.length; i++) {
      const [prev, current, next] = frames.slice(i - 1, i + 2);
      if ([prev,current,next].every(f => f.direction === direction) &&
          prev.pose.startsWith("step") && next.pose.startsWith("step") &&
          !current.pose.startsWith("step") && prev.transform !== current.transform &&
          current.transform !== next.transform) lost++;
    }
  }
  assert.ok(["rest","breathe"].includes(frames.at(-1).pose), label + " stops on release");
  console.log(label, frames.length, "animation samples;", lost, "interrupted strides");
  assert.equal(lost, 0, label + " uninterrupted strides");
}

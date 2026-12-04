import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { openBrowser } from "./chrome.mjs";
import { execFileSync } from "node:child_process";

const root = new URL("../../frontend/", import.meta.url);
const empty =
  '<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="/css/main.css"><link rel="stylesheet" href="/css/game.css"><link rel="stylesheet" href="/css/combat.css"><main class="multiplayer" data-playing="true"></main>';
const revision = process.argv[2];
if (revision && !/^[a-f0-9]{7,40}$/i.test(revision))
  throw Error("Pass a baseline commit hash or omit it for the workspace");
const server = createServer(async (req, res) => {
  try {
    const path = new URL(req.url, "http://localhost").pathname.slice(1);
    const url = new URL(path, root);
    if (!url.href.startsWith(root.href)) throw Error();
    const type = {
      js: "text/javascript",
      css: "text/css",
      svg: "image/svg+xml",
    }[path.split(".").pop()];
    const body = !path
      ? empty
      : path === "m4-browser.html"
        ? await readFile(new URL("../m4-browser.html", import.meta.url))
        : revision
          ? execFileSync("git", ["show", revision + ":frontend/" + path], {
              stdio: ["ignore", "pipe", "ignore"],
            })
          : await readFile(url);
    res.writeHead(200, { "Content-Type": type || "text/html" }).end(body);
  } catch {
    res.writeHead(404).end();
  }
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
let browser;
try {
  browser = await openBrowser();
  const page = await browser.page();
  await page.navigate("http://127.0.0.1:" + server.address().port);
  await page.command("Page.bringToFront");
  console.log(
    (await browser.call("Browser.getVersion")).product,
    await page.evaluate("document.visibilityState"),
  );
  await page.command("Performance.enable");
  await page.command("LayerTree.enable");
  let layers = 0,
    trace,
    finish;
  browser.listeners.add((m) => {
    if (m.method === "LayerTree.layerTreeDidChange" && m.params.layers)
      layers = Math.max(layers, m.params.layers.length);
    if (m.method === "Tracing.dataCollected")
      for (const e of m.params.value) {
        if (e.name === "Paint") trace.paints++;
        if (e.name === "MinorGC" || e.name === "MajorGC") trace.gc++;
      }
    if (m.method === "Tracing.tracingComplete") finish();
  });
  const script = await readFile(
    new URL("scenario.js", import.meta.url),
    "utf8",
  );
  await page.evaluate("(async () => {" + script + "})()");
  // Warm both revisions' sprite cache and layout before starting timed traces.
  await page.evaluate("window.measure('combat')");
  const metrics = async () =>
    Object.fromEntries(
      (await page.command("Performance.getMetrics")).metrics.map((m) => [
        m.name,
        m.value,
      ]),
    );
  for (const scene of [
    "idle",
    "walking",
    "combat",
    "chat",
    "spectator",
    "resume",
    ...(!revision ? ["advanced"] : []),
  ]) {
    const before = await metrics();
    layers = 0;
    trace = { paints: 0, gc: 0 };
    await browser.call("Tracing.start", {
      categories: "devtools.timeline,v8",
      transferMode: "ReportEvents",
    });
    const frames = await page.evaluate(
      "window.measure(" + JSON.stringify(scene) + ")",
    );
    const after = await metrics();
    const done = new Promise((resolve) => (finish = resolve));
    await browser.call("Tracing.end");
    await done;
    console.log(
      JSON.stringify({
        scene,
        ...frames,
        layout: after.LayoutCount - before.LayoutCount,
        style: after.RecalcStyleCount - before.RecalcStyleCount,
        mainMs: Math.round(1000 * (after.TaskDuration - before.TaskDuration)),
        scriptMs: Math.round(
          1000 * (after.ScriptDuration - before.ScriptDuration),
        ),
        ...trace,
        layers,
        heapMB: +(after.JSHeapUsedSize / 1048576).toFixed(2),
      }),
    );
  }
  if (!revision) {
    await page.navigate(
      "http://127.0.0.1:" + server.address().port + "/m4-browser.html",
    );
    const result = await page.evaluate(
      'new Promise((resolve,reject)=>{ const output=document.querySelector("output");const check=()=>{if(/^(Passed|Failed)/.test(output.textContent)){observer.disconnect();clearTimeout(timer);resolve(output.textContent)}};const observer=new MutationObserver(check);observer.observe(output,{childList:true});const timer=setTimeout(()=>reject(Error("M4 fixture timed out")),18000);check()})',
    );
    if (!result.startsWith("Passed")) throw Error(result);
    console.log(result);
  }
} finally {
  try {
    await browser?.close();
  } finally {
    server.close();
  }
}

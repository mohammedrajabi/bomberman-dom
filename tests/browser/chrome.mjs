import { spawn } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { once } from "node:events";

// Drive a fresh, disposable desktop Chrome profile over the DevTools Protocol.
export async function openBrowser() {
  const directory = await mkdtemp(join(tmpdir(), "arena-qa-"));
  const binary =
    process.env.CHROME_BIN ||
    (process.platform === "win32"
      ? "C:/Program Files/Google/Chrome/Application/chrome.exe"
      : "google-chrome");
  const chrome = spawn(
    binary,
    [
      "--headless=new",
      "--mute-audio",
      "--no-first-run",
      "--disable-background-networking",
      "--disable-extensions",
      "--remote-debugging-address=127.0.0.1",
      "--remote-debugging-port=0",
      "--user-data-dir=" + directory,
      "about:blank",
    ],
    { windowsHide: true, stdio: ["ignore", "ignore", "pipe"] },
  );
  let ws;
  const closed = new Promise(resolve => chrome.once("exit", resolve).once("error", resolve));
  async function close() {
    ws?.close();
    chrome.kill();
    await closed;
    await rm(directory, {
      recursive: true,
      force: true,
      maxRetries: 8,
      retryDelay: 150,
    });
  }
  try {
    const url = await new Promise((resolve, reject) => {
      let buffer = "";
      const timeout = setTimeout(
        () => reject(Error("Chrome startup timed out")),
        15000,
      );
      chrome.stderr.on("data", (data) => {
        buffer = (buffer + data).slice(-4000);
        const match = buffer.match(/DevTools listening on (ws:\/\/[^\s]+)\s/);
        if (match) {
          clearTimeout(timeout);
          resolve(match[1]);
        }
      });
      chrome.once("error", error => { clearTimeout(timeout); reject(error); });
      chrome.once("exit", () => {
        clearTimeout(timeout);
        reject(Error("Chrome stopped"));
      });
    });
    ws = new WebSocket(url);
    await once(ws, "open");
    let sequence = 0;
    const pending = new Map();
    const listeners = new Set();
    ws.onmessage = ({ data }) => {
      const msg = JSON.parse(data);
      if (msg.id) {
        const task = pending.get(msg.id);
        if (!task) return;
        pending.delete(msg.id);
        if (msg.error) task.reject(Error(msg.error.message));
        else task.resolve(msg.result);
      } else for (const fn of listeners) fn(msg);
    };
    function call(method, params = {}, sessionId) {
      const id = ++sequence;
      return new Promise((resolve, reject) => {
        pending.set(id, { resolve, reject });
        ws.send(JSON.stringify({ id, method, params, sessionId }));
      });
    }
    async function page() {
      const { targetId } = await call("Target.createTarget", {
        url: "about:blank",
      });
      const { sessionId } = await call("Target.attachToTarget", {
        targetId,
        flatten: true,
      });
      const command = (method, params) => call(method, params, sessionId);
      await command("Emulation.setDeviceMetricsOverride", {
        width: 1280,
        height: 720,
        deviceScaleFactor: 1,
        mobile: false,
      });
      async function evaluate(expression) {
        const value = await command("Runtime.evaluate", {
          expression,
          returnByValue: true,
          awaitPromise: true,
          userGesture: true,
        });
        if (value.exceptionDetails)
          throw Error(
            value.exceptionDetails.exception?.description ||
              value.exceptionDetails.text,
          );
        return value.result.value;
      }
      return {
        command,
        evaluate,
        sessionId,
        async navigate(url) {
          await command("Page.enable");
          const loaded = new Promise((resolve) => {
            function listener(msg) {
              if (
                msg.sessionId === sessionId &&
                msg.method === "Page.loadEventFired"
              ) {
                listeners.delete(listener);
                resolve();
              }
            }
            listeners.add(listener);
          });
          await command("Page.navigate", { url });
          await loaded;
        },
      };
    }
    return { page, call, listeners, close };
  } catch (e) {
    await close();
    throw e;
  }
}

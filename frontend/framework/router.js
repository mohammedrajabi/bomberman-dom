import { addHandler, removeHandler } from "./events.js";

export function createRouter(routes) {
  let started = false;
  let lastPath;

  function handleRoute() {
    const path = window.location.hash.slice(1) || "/";
    if (path === lastPath) {
      return;
    }
    lastPath = path;

    const handler = Object.hasOwn(routes, path) ? routes[path] : undefined;
    if (typeof handler === "function") {
      handler();
    } else {
      console.warn("Route not found:", path);
    }
  }

  function navigate(path) {
    if (!started) {
      return;
    }

    const url = new URL(window.location.href);
    url.hash = path || "/";
    if (url.hash !== window.location.hash) {
      // pushState changes the fragment without firing hashchange.
      window.history.pushState(null, "", url.href);
    }
    handleRoute();
  }

  function start() {
    if (started) {
      return;
    }

    started = true;
    lastPath = undefined;
    addHandler(window, "hashchange", handleRoute);
    handleRoute();
  }

  function stop() {
    if (!started) {
      return;
    }

    removeHandler(window, "hashchange", handleRoute);
    started = false;
  }

  return {
    navigate,
    start,
    stop,
  };
}

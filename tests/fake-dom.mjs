// Just enough DOM for Mini-Framework components to be built and driven in Node.
export const created = [];

function fakeNode(tag) {
  const attributes = new Map();
  let text = "";
  const node = {
    localName: tag, children: [], parentNode: null, value: "", checked: false, open: false,
    scrollTop: 0, scrollHeight: 0, clientHeight: 0,
    onclick: null, onchange: null, oninput: null, onkeydown: null, oncancel: null, onclose: null, onsubmit: null,
    classList: { add() {}, remove() {}, toggle() {} },
    get type() { return attributes.get("type") ?? ""; },
    get disabled() { return attributes.has("disabled"); },
    get hidden() { return attributes.has("hidden"); },
    get textContent() { return text + node.children.map((child) => child.textContent).join(""); },
    set textContent(value) {
      for (const child of node.children) child.parentNode = null;
      node.children = [];
      text = value;
    },
    getAttribute: (name) => attributes.get(name) ?? null,
    setAttribute: (name, value) => attributes.set(name, value),
    removeAttribute: (name) => attributes.delete(name),
    appendChild(child) { node.children.push(child); child.parentNode = node; },
    remove() {
      if (!node.parentNode) return;
      node.parentNode.children = node.parentNode.children.filter((child) => child !== node);
      node.parentNode = null;
    },
    focus() {}, showModal() { node.open = true; }, close() { node.open = false; },
  };
  created.push(node);
  return node;
}

globalThis.document = { createElement: fakeNode };
globalThis.requestAnimationFrame ??= (callback) => callback();

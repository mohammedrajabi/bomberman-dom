import { addHandler, clearHandlers, removeHandler } from "./events.js";

// HTML boolean attributes supported by attr(), plus the boolean form of hidden.
const booleanAttributes = new Set([
  "allowfullscreen",
  "alpha",
  "async",
  "autofocus",
  "autoplay",
  "checked",
  "controls",
  "default",
  "defer",
  "disabled",
  "formnovalidate",
  "headingreset",
  "hidden",
  "inert",
  "ismap",
  "itemscope",
  "loop",
  "multiple",
  "muted",
  "nomodule",
  "novalidate",
  "open",
  "playsinline",
  "readonly",
  "required",
  "reversed",
  "selected",
  "shadowrootclonable",
  "shadowrootcustomelementregistry",
  "shadowrootdelegatesfocus",
  "shadowrootserializable",
]);

const buildersByNode = new WeakMap();

function cleanupSubtree(node) {
  const builder = buildersByNode.get(node);
  if (builder) {
    builder.cleanup();
    return;
  }

  // mount() can put builders beneath native elements within a builder's subtree.
  for (const child of node.children) {
    cleanupSubtree(child);
  }
}

class ElementBuilder {
  constructor(tag) {
    this.node = document.createElement(tag);
    this.subscriptions = [];
    buildersByNode.set(this.node, this); // adding node and builder to our WeakMap
  }

  get childBuilders() {
    const builders = [];

    for (const node of this.node.children) {
      const builder = buildersByNode.get(node);

      if (builder) {
        builders.push(builder);
      }
    }

    return builders;
  }

  text(value) {
    const text = String(value);
    const children = Array.from(this.node.children); // converting html array to js array
    this.node.textContent = text;

    // textContent removes the children from the DOM, so here we are cleanup them also.
    for (const child of children) {
      if (!child.parentNode) {
        cleanupSubtree(child);
      }
    }

    return this;
  }

  attr(name, value) {
    const attributeName = `${name}`;
    const isBoolean =
      typeof value === "boolean" &&
      booleanAttributes.has(attributeName.toLowerCase());
    if (isBoolean && !value) {
      return this.removeAttr(attributeName);
    }

    this.node.setAttribute(attributeName, isBoolean ? "" : String(value));
    return this;
  }

  value(value) {
    const { node } = this;
    if (
      (node.localName !== "input" && node.localName !== "textarea") ||
      typeof value !== "string"
    ) {
      throw new TypeError(
        "value() requires a string and an input or textarea element.",
      );
    }

    // Avoid a redundant write to the value of a focused control.
    if (node.value !== value) {
      node.value = value;
    }
    return this;
  }

  checked(checked) {
    const { node } = this;
    if (
      node.localName !== "input" ||
      (node.type !== "checkbox" && node.type !== "radio") ||
      typeof checked !== "boolean"
    ) {
      throw new TypeError(
        "checked() requires a boolean and a checkbox or radio input.",
      );
    }

    node.checked = checked;
    return this;
  }

  focus() {
    this.node.focus();
    return this;
  }

  class(name) {
    this.node.classList.add(...name.trim().split(/\s+/));
    return this;
  }

  child(childElement) {
    this.node.appendChild(childElement.node);
    return this;
  }

  children(...elements) {
    for (const child of elements) {
      this.child(child);
    }
    return this;
  }

  mount(target) {
    target.appendChild(this.node);
    return this;
  }

  on(event, callback) {
    addHandler(this.node, event, callback);
    return this;
  }

  off(event, callback) {
    removeHandler(this.node, event, callback);
    return this;
  }

  removeAttr(name) {
    this.node.removeAttribute(name);
    return this;
  }

  removeClass(name) {
    this.node.classList.remove(...name.trim().split(/\s+/));
    return this;
  }

  toggleClass(name) {
    this.node.classList.toggle(name);
    return this;
  }

  clear() {
    // clear() reuses your existing text() method to empty an element instead of writing the same cleanup logic again.
    // This follows the programming principle DRY (Don't Repeat Yourself).
    return this.text("");
  }

  replaceWith(newElement) {
    if (newElement !== this && this.node.parentNode) {
      this.node.replaceWith(newElement.node); // replaceWith() is a built-in JavaScript DOM method
      if (!this.node.parentNode) {
        this.cleanup();
      }
    }
    return newElement;
  }

  bindText(stateObject) {
    this.text(stateObject.get());

    let active = true;
    const unsubscribe = stateObject.subscribe((value) => {
      if (active) {
        this.text(value);
      }
    });

    this.subscriptions.push(() => {
      // A state update may already have captured this callback before cleanup.
      active = false;
      unsubscribe();
    });

    return this;
  }

  remove() {
    this.node.remove();
    if (!this.node.parentNode) {
      this.cleanup();
    }
    return this;
  }

  cleanup() {
    clearHandlers(this.node);

    for (const unsubscribe of this.subscriptions.splice(0)) {
      unsubscribe();
    }

    for (const child of this.node.children) {
      cleanupSubtree(child);
    }

    return this;
  }
}

export function element(tag) {
  return new ElementBuilder(tag);
}

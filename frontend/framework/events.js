const handlersByNode = new WeakMap();

// Executes all registered handlers for an event.
// A dispatcher is needed because properties like onclick can hold only one function.
function dispatch(node, entry, args) {
  const handlers = [...entry.handlers];
  const [event] = args;

  // Save the original stopImmediatePropagation method.
  const stopImmediatePropagation = event?.stopImmediatePropagation;

  // Check whether the event has its own stopImmediatePropagation property.
  const originalDescriptor =
    event == null
      ? undefined
      : Object.getOwnPropertyDescriptor(event, "stopImmediatePropagation");

  // Determine whether we can temporarily override stopImmediatePropagation.
  const canIntercept =
    typeof stopImmediatePropagation === "function" &&
    (originalDescriptor
      ? originalDescriptor.configurable
      : Object.isExtensible(event));

  let stopped = false;

  // Override stopImmediatePropagation so it also stops our framework's handler queue.
  if (canIntercept) {
    Object.defineProperty(event, "stopImmediatePropagation", {
      configurable: true,
      writable: true,
      value() {
        // Preserve the browser's original behavior.
        stopImmediatePropagation.call(this);

        // Stop executing the remaining framework handlers.
        if (this === event) {
          stopped = true;
        }
      },
    });
  }

  try {
    let result;

    // Execute the original event handler that existed before our dispatcher.
    if (entry.previous) {
      try {
        result = entry.previous.apply(node, args);
      } catch (error) {
        reportError(error);
      }
    }

    // Execute each registered framework handler.
    for (const [callback, registration] of handlers) {
      // Stop if stopImmediatePropagation() was called.
      if (stopped) {
        break;
      }

      // Skip handlers that were removed or replaced during dispatch.
      if (entry.handlers.get(callback) !== registration) {
        continue;
      }

      try {
        registration(...args);
      } catch (error) {
        // Report the error without stopping the remaining handlers.
        reportError(error);
      }
    }

    // Return the result of the original event handler.
    return result;
  } finally {
    // Restore the event's original stopImmediatePropagation property.
    if (canIntercept && originalDescriptor) {
      Object.defineProperty(
        event,
        "stopImmediatePropagation",
        originalDescriptor,
      );
    } else if (canIntercept) {
      // Remove our temporary override if the property did not originally exist.
      delete event.stopImmediatePropagation;
    }
  }
}

// Removes the framework's dispatcher and restores the original event handler.
function releaseDispatcher(node, property, entry) {
  entry.handlers.clear();

  // Restore the original handler only if our dispatcher is still assigned.
  if (node[property] === entry.dispatcher) {
    node[property] = entry.previous;
  }
}

/*
 * EVENT HANDLING DATA STRUCTURES
 *
 * handlersByNode (WeakMap):
 *   Stores event information for each DOM element.
 *   Key = DOM element, Value = events Map.
 *
 * events (Map):
 *   Stores event entries for one DOM element.
 *   Key = event property (e.g., "onclick"), Value = entry.
 *
 * entry (Object):
 *   Contains information about one event type:
 *   - previous: Original event handler before our dispatcher.
 *   - handlers: Map of registered framework callbacks.
 *   - dispatcher: Function that executes the handlers.
 *
 * handlers (Map):
 *   Key = original callback, Value = wrapper function.
 *   Prevents duplicate registrations and supports handler removal.
 *
 * dispatcher (Function):
 *   Assigned to the DOM element's event property.
 *   Calls dispatch() when the event occurs.
 *
 * STRUCTURE:
 *
 * handlersByNode (WeakMap)
 *   └── button (DOM element)
 *        └── events (Map)
 *             └── "onclick" → entry
 *                  ├── previous → original onclick handler
 *                  ├── handlers → Map(callback → wrapper)
 *                  └── dispatcher → dispatch function
 */

// Registers a new event handler for a DOM element.
export function addHandler(node, type, callback) {
  if (callback == null) {
    return;
  }

  if (typeof callback !== "function" && typeof callback !== "object") {
    throw new TypeError(
      "An event handler must be a function or a listener object.",
    );
  }

  const property = `on${type}`;

  if (!(property in node)) {
    throw new TypeError(`This target does not support ${property}.`);
  }

  const events = handlersByNode.get(node) ?? new Map();
  let entry = events.get(property);

  // Create a new entry if this event has not been registered before.
  if (!entry) {
    // Save the original handler and initialize an empty handlers Map.
    entry = { previous: node[property], handlers: new Map() };

    // Create one dispatcher to execute all callbacks for this event type.
    entry.dispatcher = function (...args) {
      return dispatch(this, entry, args);
    };

    node[property] = entry.dispatcher; // this line connects the framework to the browser's event system:
    events.set(property, entry);
    handlersByNode.set(node, events);
  }

  // Prevent registering the same callback more than once.
  if (entry.handlers.has(callback)) {
    return;
  }

  // Store the callback and its wrapper function.
  entry.handlers.set(callback, (...args) => {
    if (typeof callback === "function") {
      // Execute a function callback with node as its 'this' value.
      Reflect.apply(callback, node, args);
    } else {
      // Execute the handleEvent method of a listener object.
      callback.handleEvent(...args);
    }
  });
}

// Removes a specific event handler from a DOM element.
export function removeHandler(node, type, callback) {
  const property = `on${type}`;

  const events = handlersByNode.get(node);
  const entry = events?.get(property);

  // Remove the callback. Stop if it was not registered.
  if (!entry?.handlers.delete(callback)) {
    return;
  }

  // If no handlers remain, remove the dispatcher for this event.
  if (entry.handlers.size === 0) {
    releaseDispatcher(node, property, entry);
    events.delete(property);
  }

  // If the element has no remaining events, remove it from the WeakMap.
  if (events.size === 0) {
    handlersByNode.delete(node);
  }
}

// Removes all framework event handlers registered on a DOM element.
export function clearHandlers(node) {
  const events = handlersByNode.get(node);
  if (!events) {
    return;
  }

  for (const [property, entry] of events) {
    releaseDispatcher(node, property, entry);
  }

  handlersByNode.delete(node);
}

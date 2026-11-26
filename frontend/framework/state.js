export function state(initialValue) {
  let value = initialValue;
  const subscribers = new Set();

  return {
    get() {
      return value;
    },

    set(newValue) {
      if (Object.is(value, newValue)) {
        return;
      }

      value = newValue;

      for (const callback of [...subscribers]) {
        callback(value);
      }
    },

    subscribe(callback) {
      subscribers.add(callback);

      return () => {
        subscribers.delete(callback);
      };
    },
  };
}

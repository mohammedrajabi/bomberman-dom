// Go remains the authority for identity and the 30-second reservation.
const grace = 30_000;
const maxBackoff = 4_000;

export function createSocketClient({
  getToken = () => "",
  onStatus = () => {},
  onMessage = () => {},
  onError = () => {},
  onExpired = () => {},
  now = Date.now,
  schedule = setTimeout,
  cancel = clearTimeout,
  open = () => {
    const url = new URL("/ws", location.href);
    url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
    return new WebSocket(url);
  },
} = {}) {
  let socket,
    retry,
    expiry,
    deadline,
    handshake,
    attempt = 0,
    ready = false,
    resuming = false;
  let retryPublic = true;

  function clearTimers() {
    cancel(retry);
    cancel(expiry);
    cancel(handshake);
    retry = expiry = deadline = handshake = undefined;
    attempt = 0;
  }
  function detach() {
    cancel(handshake);
    const old = socket;
    socket = undefined;
    ready = resuming = false;
    if (old) {
      old.onopen = old.onmessage = old.onerror = old.onclose = null;
      old.close();
    }
  }
  function expired(reason) {
    detach();
    clearTimers();
    onExpired(reason);
    onStatus("Session expired");
  }
  function startWindow() {
    if (deadline !== undefined) return;
    deadline = now() + grace;
    expiry = schedule(
      () => expired("Your session expired. Join again to play."),
      grace,
    );
  }
  function lost() {
    detach();
    onStatus("Connection lost");
    if (!getToken()) {
      if (retryPublic)
        retry = schedule(connect, Math.min(500 * 2 ** attempt++, maxBackoff));
      return;
    }
    startWindow();
    if (now() >= deadline)
      return expired("Your session expired. Join again to play.");
    const delay = Math.min(500 * 2 ** attempt++, maxBackoff);
    cancel(retry);
    if (now() + delay < deadline) retry = schedule(connect, delay);
  }
  function connect() {
    if (socket) return;
    if (getToken()) startWindow();
    if (deadline !== undefined && now() >= deadline)
      return expired("Your session expired. Join again to play.");
    cancel(retry);
    onStatus(
      deadline === undefined && !attempt ? "Connecting…" : "Reconnecting…",
    );
    let current;
    try {
      current = open();
    } catch {
      lost();
      return;
    }
    socket = current;
    handshake = schedule(() => {
      if (current === socket) lost();
    }, 5000);
    current.onopen = () => {
      if (socket !== current) return;
      const token = getToken();
      if (token) {
        resuming = true;
        onStatus("Reconnecting…");
        try {
          current.send(
            JSON.stringify({ type: "session.resume", payload: { token } }),
          );
        } catch {
          lost();
        }
      } else {
        clearTimers();
        ready = true;
        onStatus("Connected");
      }
    };
    current.onclose = (event) => {
      if (current !== socket) return;
      if (event.code === 4001) expired("Your session is open in another tab.");
      else lost();
    };
    current.onerror = () => {
      if (current === socket) onError("The connection was interrupted.");
    };
    current.onmessage = (event) => {
      if (current !== socket) return;
      let message;
      try {
        message = JSON.parse(event.data);
      } catch {
        /* Report below. */
      }
      if (
        !message ||
        typeof message.type !== "string" ||
        !message.payload ||
        typeof message.payload !== "object" ||
        Array.isArray(message.payload)
      ) {
        onError("Received an invalid server message.");
        return;
      }
      if (resuming && message.type === "session.rejected") {
        // The socket can still watch the public lobby after the credential expires.
        clearTimers();
        resuming = false;
        ready = true;
        onExpired(message.payload.message);
        onStatus("Session expired", true);
        send("lobby.watch");
        return;
      }
      if (resuming && message.type === "session.accepted") {
        clearTimers();
        resuming = false;
        ready = true;
        onMessage(message);
        onStatus("Reconnected");
        return;
      }
      if (message.type === "session.accepted") retryPublic = true;
      onMessage(message);
    };
  }
  function send(type, payload = {}) {
    if (!ready || socket?.readyState !== 1) return false;
    if (type === "session.leave") retryPublic = false;
    try {
      socket.send(JSON.stringify({ type, payload }));
      return true;
    } catch {
      lost();
      return false;
    }
  }
  return {
    connect,
    send,
    recover() {
      if (deadline !== undefined || retry !== undefined) connect();
    },
    disconnect() {
      clearTimers();
      detach();
      onStatus("Disconnected");
    },
  };
}

// Transport only: application state and screen rendering belong to the caller.
// WebSocket client manager
export function createSocketClient({
  onStatus = () => {},
  onMessage = () => {},
  onError = () => {},
} = {}) {
  let socket;

  function disconnect() {
    if (socket) {
      const previous = socket;
      socket = undefined;
      previous.close(1000, "client disconnecting");
    }
    onStatus("Disconnected");
  }

  function connect() {
    if (socket) disconnect();
    onStatus("Connecting…");
    const url = new URL("/ws", window.location.href);
    url.protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
    let current;
    try {
      // Create a WebSocket object and initiates the connection to the backend.
      current = new WebSocket(url); // represents the specific connection created by this call to connect().
      socket = current; // represents the application's active connection.
    } catch {
      onStatus("Error");
      onError("Could not open WebSocket. Open the app through the Go server.");
      return;
    }

    // WebSocket event handlers
    current.onopen = () => {
      // Checks whether this connection is still the active connection
      if (socket === current) onStatus("Connected");
    };
    current.onclose = () => {
      if (socket !== current) return;
      socket = undefined;
      onStatus("Disconnected");
    };
    current.onerror = () => {
      if (socket !== current) return;
      onStatus("Error");
      onError(
        "WebSocket connection failed. Check that the Go server is running.",
      );
    };
    // onmessage is automatically called whenever the backend sends a WebSocket message.
    current.onmessage = (event) => {
      if (socket !== current) return;
      let message;
      try {
        message = JSON.parse(event.data);
        if (
          !message ||
          typeof message.type !== "string" ||
          !message.payload ||
          typeof message.payload !== "object" ||
          Array.isArray(message.payload)
        ) {
          throw new Error("Invalid envelope");
        }
      } catch {
        onError("Received an invalid JSON message from the server.");
        return;
      }
      onMessage(message);
    };
  }

  function send(type, payload = {}) {
    if (!socket || socket.readyState !== WebSocket.OPEN) {
      onError("No active connection. Select Reconnect to try again.");
      return false;
    }

    try {
      socket.send(JSON.stringify({ type, payload }));
      return true;
    } catch {
      onError("Could not send the message.");
      return false;
    }
  }

  return { connect, disconnect, send };
}

// The socket carries wake-ups only. Always read current state through the authenticated HTTP endpoint.
export function subscribe(
  issue: () => Promise<{ ticket: string }>,
  refresh: () => void,
  connected: (value: boolean) => void,
  denied?: () => void,
) {
  let active = true,
    failures = 0;
  let socket: WebSocket | undefined,
    retry: number | undefined,
    watchdog: number | undefined;
  function reconnect() {
    if (!active) return;
    socket = undefined;
    connected(false);
    clearTimeout(watchdog);
    clearTimeout(retry);
    const delay = Math.min(30000, 2000 * 2 ** Math.min(failures++, 4));
    if (!active) return;
    retry = window.setTimeout(connect, delay + Math.random() * 1500);
  }
  async function connect() {
    try {
      const { ticket } = await issue();
      if (!active) return;
      const ws = new WebSocket(
        (process.env.NEXT_PUBLIC_API_ORIGIN ?? "http://127.0.0.1:8000").replace(
          /^http/,
          "ws",
        ) + "/v1/live",
      );
      socket = ws;
      function timeout() {
        if (!active || socket !== ws) return;
        // Closing a half-open mobile connection can take another TCP timeout.
        reconnect();
        ws.close();
      }
      watchdog = window.setTimeout(timeout, 10000);
      ws.onopen = () => {
        if (active && socket === ws) ws.send(ticket);
      };
      ws.onmessage = (e) => {
        if (!active || socket !== ws) return;
        clearTimeout(watchdog);
        watchdog = window.setTimeout(timeout, 35000);
        failures = 0;
        connected(true);
        if (e.data === "refresh") refresh();
      };
      ws.onclose = () => {
        if (!active || socket !== ws) return;
        reconnect();
      };
    } catch (error) {
      if (!active) return;
      if (
        denied &&
        error instanceof Error &&
        ["401", "403"].includes(error.message)
      ) {
        denied();
        return;
      }
      reconnect();
    }
  }
  void connect();
  return () => {
    active = false;
    clearTimeout(retry);
    clearTimeout(watchdog);
    socket?.close();
  };
}

// Plain TypeScript (no React): Phase 0 connection check against the server's
// /ws echo route.

/** The message sent to the server; the echo must match it exactly. */
export const ECHO_PROBE = "droplink-echo-check";

/** How long to wait for the echo, including a sleeping server waking up. */
export const ECHO_TIMEOUT_MS = 90_000;

export type EchoResult =
  | { ok: true; roundTripMs: number }
  | { ok: false; reason: "timeout" | "closed" | "wrong_reply" | "error" };

/** The parts of the browser WebSocket we use, so tests can pass a fake. */
export interface SocketLike {
  onopen: (() => void) | null;
  onmessage: ((event: { data: unknown }) => void) | null;
  onerror: (() => void) | null;
  onclose: (() => void) | null;
  send(data: string): void;
  close(): void;
}

/** Wraps the browser's WebSocket in the small SocketLike shape. */
function openBrowserSocket(url: string): SocketLike {
  const ws = new WebSocket(url);
  const socket: SocketLike = {
    onopen: null,
    onmessage: null,
    onerror: null,
    onclose: null,
    send: (data) => ws.send(data),
    close: () => ws.close(),
  };
  ws.onopen = () => socket.onopen?.();
  ws.onmessage = (event) => socket.onmessage?.({ data: event.data });
  ws.onerror = () => socket.onerror?.();
  ws.onclose = () => socket.onclose?.();
  return socket;
}

/**
 * Opens a WebSocket, sends ECHO_PROBE and waits for the same text back.
 * Always closes the socket and clears its timer before resolving.
 */
export function checkEcho(
  url: string,
  openSocket: (url: string) => SocketLike = openBrowserSocket,
  timeoutMs: number = ECHO_TIMEOUT_MS,
  now: () => number = () => performance.now(),
): Promise<EchoResult> {
  return new Promise((resolve) => {
    const socket = openSocket(url);
    let sentAt = 0;
    let finished = false;

    const finish = (result: EchoResult) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      socket.onopen = null;
      socket.onmessage = null;
      socket.onerror = null;
      socket.onclose = null;
      socket.close();
      resolve(result);
    };

    const timer = setTimeout(() => finish({ ok: false, reason: "timeout" }), timeoutMs);

    socket.onopen = () => {
      sentAt = now();
      socket.send(ECHO_PROBE);
    };
    socket.onmessage = (event) => {
      if (event.data === ECHO_PROBE) {
        finish({ ok: true, roundTripMs: Math.round(now() - sentAt) });
      } else {
        finish({ ok: false, reason: "wrong_reply" });
      }
    };
    socket.onerror = () => finish({ ok: false, reason: "error" });
    socket.onclose = () => finish({ ok: false, reason: "closed" });
  });
}

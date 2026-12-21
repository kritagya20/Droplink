import { afterEach, describe, expect, it, vi } from "vitest";
import { ECHO_PROBE, checkEcho, type SocketLike } from "./echoCheck";

/** A fake WebSocket the test drives by hand. */
class FakeSocket implements SocketLike {
  onopen: (() => void) | null = null;
  onmessage: ((event: { data: unknown }) => void) | null = null;
  onerror: (() => void) | null = null;
  onclose: (() => void) | null = null;
  sent: string[] = [];
  closed = false;
  send(data: string) {
    this.sent.push(data);
  }
  close() {
    this.closed = true;
  }
}

function start(timeoutMs = 1000) {
  const socket = new FakeSocket();
  let clock = 0;
  const result = checkEcho("ws://test/ws", () => socket, timeoutMs, () => clock);
  return {
    socket,
    result,
    advanceClock: (ms: number) => {
      clock += ms;
    },
  };
}

afterEach(() => {
  vi.useRealTimers();
});

describe("checkEcho", () => {
  it("succeeds when the server echoes the probe, and closes the socket", async () => {
    const { socket, result, advanceClock } = start();
    socket.onopen?.();
    expect(socket.sent).toEqual([ECHO_PROBE]);
    advanceClock(42);
    socket.onmessage?.({ data: ECHO_PROBE });
    await expect(result).resolves.toEqual({ ok: true, roundTripMs: 42 });
    expect(socket.closed).toBe(true);
  });

  it("fails on a different reply", async () => {
    const { socket, result } = start();
    socket.onopen?.();
    socket.onmessage?.({ data: "something else" });
    await expect(result).resolves.toEqual({ ok: false, reason: "wrong_reply" });
  });

  it("fails when the connection closes first", async () => {
    const { socket, result } = start();
    socket.onclose?.();
    await expect(result).resolves.toEqual({ ok: false, reason: "closed" });
  });

  it("fails on a connection error", async () => {
    const { socket, result } = start();
    socket.onerror?.();
    await expect(result).resolves.toEqual({ ok: false, reason: "error" });
    expect(socket.closed).toBe(true);
  });

  it("times out and closes the socket", async () => {
    vi.useFakeTimers();
    const { socket, result } = start(500);
    vi.advanceTimersByTime(500);
    await expect(result).resolves.toEqual({ ok: false, reason: "timeout" });
    expect(socket.closed).toBe(true);
  });

  it("ignores events after it has finished", async () => {
    const { socket, result } = start();
    socket.onerror?.();
    socket.onmessage?.({ data: ECHO_PROBE });
    await expect(result).resolves.toEqual({ ok: false, reason: "error" });
  });
});

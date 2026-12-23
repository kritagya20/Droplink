import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { checkServer } from "./serverCheck";
import type { SocketLike } from "./serverLink";

const fakeSocket = () => {
  const close = vi.fn<() => void>();
  const socket: SocketLike = { onopen: null, onmessage: null, onclose: null, send: () => undefined, close };
  return { socket, close };
};

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

it("says yes when the server opens, no when it refuses or stays silent, and always hangs up", async () => {
  const cases: [(socket: SocketLike) => void, boolean][] = [
    [(socket) => socket.onopen?.(), true],
    [(socket) => socket.onclose?.(), false],
    [() => vi.advanceTimersByTime(15_000), false],
  ];
  for (const [happens, answer] of cases) {
    const { socket, close } = fakeSocket();
    const result = checkServer(() => socket);
    happens(socket);
    expect(await result).toBe(answer);
    expect(close).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(0);
  }
});

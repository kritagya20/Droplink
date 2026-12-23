import type { SocketLike } from "./serverLink";

const CHECK_MS = 15_000;

/** Finds out whether the server accepts connections, by opening one and closing it again. */
export function checkServer(openSocket: () => SocketLike): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = openSocket();
    const finish = (works: boolean) => {
      clearTimeout(timer);
      socket.onopen = null;
      socket.onclose = null;
      socket.close();
      resolve(works);
    };
    const timer = setTimeout(() => finish(false), CHECK_MS);
    socket.onopen = () => finish(true);
    socket.onclose = () => finish(false);
  });
}

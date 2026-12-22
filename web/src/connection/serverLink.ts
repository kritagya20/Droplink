import { encode, parseServerMessage, type ClientMessage, type ServerMessage } from "../protocol/server";

const OPEN_MS = 15_000;
const PING_MS = 25_000;
const PONG_MS = 5_000;
const MAX_TRIES = 10;

/** The parts of the browser WebSocket we use, so tests can pass a fake. */
export interface SocketLike {
  onopen: (() => void) | null;
  onmessage: ((event: { data: unknown }) => void) | null;
  onclose: (() => void) | null;
  send(data: string): void;
  close(): void;
}

/** What the link reports back. */
export interface ServerEvents {
  open(): void;
  message(message: ServerMessage): void;
  /** The connection is gone and the link is already trying again. */
  down(): void;
  gaveUp(): void;
  badMessage(): void;
}

/** Keeps one WebSocket to the server, and opens a new one when it drops. */
export class ServerLink {
  private socket: SocketLike | null = null;
  private open = false;
  private beating = false;
  private tries = 0;
  private openTimer: ReturnType<typeof setTimeout> | undefined;
  private retryTimer: ReturnType<typeof setTimeout> | undefined;
  private pingTimer: ReturnType<typeof setTimeout> | undefined;
  private pongTimer: ReturnType<typeof setTimeout> | undefined;

  constructor(
    private readonly openSocket: () => SocketLike,
    private readonly events: ServerEvents,
    private readonly pageVisible: () => boolean = () => true,
  ) {}

  /** Opens a new connection now, dropping any old one. */
  connect(): void {
    this.drop();
    this.tries++;
    const socket = this.openSocket();
    this.socket = socket;
    this.openTimer = setTimeout(() => this.lost(), OPEN_MS);
    socket.onopen = () => {
      clearTimeout(this.openTimer);
      this.open = true;
      this.events.open();
    };
    socket.onmessage = ({ data }) => this.receive(data);
    socket.onclose = () => this.lost();
  }

  send(message: ClientMessage): void {
    if (this.open) this.socket?.send(encode(message));
  }

  /** Starts regular pings; the server refuses them before the connection has joined something. */
  startPings(): void {
    this.beating = true;
    this.ping();
  }

  /** Call when the page is shown again: a phone may report a dead connection as open. */
  checkNow(): void {
    if (this.socket === null) {
      if (this.retryTimer !== undefined) this.connect();
    } else if (this.beating) {
      this.ping();
    }
  }

  /** Closes for good. */
  stop(): void {
    this.drop();
    this.tries = 0;
  }

  private receive(data: unknown): void {
    let message: ServerMessage;
    try {
      message = parseServerMessage(data);
    } catch {
      this.events.badMessage();
      return;
    }
    this.tries = 0;
    if (message.type === "pong") clearTimeout(this.pongTimer);
    else this.events.message(message);
  }

  private ping(): void {
    clearTimeout(this.pingTimer);
    this.pingTimer = setTimeout(() => this.ping(), PING_MS);
    // A hidden page's timers are unreliable, and the server's own pings cover that time.
    if (!this.pageVisible()) return;
    this.send({ type: "ping" });
    clearTimeout(this.pongTimer);
    this.pongTimer = setTimeout(() => this.lost(), PONG_MS);
  }

  private lost(): void {
    this.drop();
    if (this.tries >= MAX_TRIES) {
      this.events.gaveUp();
      return;
    }
    // Waiting longer each time, by a random amount, keeps a restarted server from being flooded.
    const wait = Math.min(1000 * 2 ** this.tries, 10_000) * (0.5 + Math.random() / 2);
    this.retryTimer = setTimeout(() => this.connect(), wait);
    this.events.down();
  }

  private drop(): void {
    for (const timer of [this.openTimer, this.retryTimer, this.pingTimer, this.pongTimer]) clearTimeout(timer);
    this.retryTimer = undefined;
    const old = this.socket;
    this.socket = null;
    this.open = false;
    this.beating = false;
    if (old === null) return;
    old.onopen = null;
    old.onmessage = null;
    old.onclose = null;
    old.close();
  }
}

/** Wraps the browser's WebSocket in the small SocketLike shape. */
export function openBrowserSocket(url: string): SocketLike {
  const ws = new WebSocket(url);
  const socket: SocketLike = {
    onopen: null,
    onmessage: null,
    onclose: null,
    send: (data) => ws.send(data),
    close: () => ws.close(),
  };
  ws.onopen = () => socket.onopen?.();
  ws.onmessage = (event: MessageEvent<unknown>) => socket.onmessage?.({ data: event.data });
  // An error is always followed by close, which is the one we act on.
  ws.onclose = () => socket.onclose?.();
  return socket;
}

import type { PeerMessage } from "../protocol/peer";
import { parseCandidate, parseDescription } from "../protocol/peer";
import type { Role, ServerMessage, SignalKind } from "../protocol/server";
import { newSecret } from "../webrtc/keyCheck";
import type { Peer, PeerFailure, PeerOptions } from "../webrtc/peerLink";
import { inviteLink, type Invite } from "./invite";
import { ServerLink, type SocketLike } from "./serverLink";

const SLOW_MS = 3_000;
const RETRY_MS = 1_000;
const MAX_ATTEMPTS = 3;
/** The joiner cannot start an attempt, so this is how long it waits before saying it is stuck. */
const JOINER_WAIT_MS = 45_000;

/** Someone asking to join. */
export interface JoinPrompt {
  id: string;
  check: string;
  expiresAt: number;
  answered: boolean;
}

/** Everything the screens need to know, one shape per situation. */
export type SessionState =
  | { kind: "idle" }
  | { kind: "connecting"; slow: boolean }
  | { kind: "hosting"; code: string; link: string; expiresAt: number; online: boolean; request: JoinPrompt | null }
  | { kind: "asking"; check: string; expiresAt: number; creatorOnline: boolean }
  | PairedState
  | { kind: "ended"; reason: string };

export interface PairedState {
  kind: "paired";
  role: Role;
  direct: "connecting" | "connected" | "stuck";
  verified: boolean;
  peerOnline: boolean;
  tests: { sent: number; delivered: number; received: number };
}

/** What a session needs from the outside, so tests can replace it. */
export interface SessionDeps {
  /** The site's address without anything after it, used to build the link. */
  pageUrl: string;
  openSocket: () => SocketLike;
  createPeer: (options: PeerOptions) => Peer;
  pageVisible?: () => boolean;
}

/** Runs one pairing from start to end: server messages, reconnects and the direct connection. */
export class Session {
  private state: SessionState = { kind: "idle" };
  private readonly listeners = new Set<() => void>();
  private readonly server: ServerLink;

  private wish: { create: true } | { join: Invite } | null = null;
  private seat: { code: string; token: string } | null = null;
  private secret: string | null = null;
  private rejoining = false;

  private peer: Peer | null = null;
  private attempt = 0;
  private failures = 0;
  private slowTimer: ReturnType<typeof setTimeout> | undefined;
  private directTimer: ReturnType<typeof setTimeout> | undefined;

  constructor(private readonly deps: SessionDeps) {
    this.server = new ServerLink(
      deps.openSocket,
      {
        open: () => this.onOpen(),
        message: (message) => this.onMessage(message),
        down: () => this.onDown(),
        gaveUp: () => this.onServerGone("unreachable"),
        badMessage: () => this.end("bad_server_message"),
      },
      deps.pageVisible,
    );
  }

  readonly getState = (): SessionState => this.state;

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  /** Opens a new room. */
  create(): void {
    if (this.state.kind !== "idle") return;
    this.secret = newSecret();
    this.begin({ create: true });
  }

  /** Asks to join a room; only call this after a person pressed Join. */
  join(invite: Invite): void {
    if (this.state.kind !== "idle") return;
    this.secret = invite.secret;
    this.begin({ join: invite });
  }

  /** Answers the request on screen, once. */
  answer(type: "approve" | "deny"): void {
    const { state } = this;
    if (state.kind !== "hosting" || !state.online || state.request === null || state.request.answered) return;
    this.server.send({ type, request_id: state.request.id });
    this.set({ ...state, request: type === "deny" ? null : { ...state.request, answered: true } });
  }

  /** Starts over with the direct connection after it got stuck. */
  retryDirect(): void {
    if (this.state.kind !== "paired" || this.state.role !== "creator") return;
    this.failures = 0;
    this.startAttempt();
  }

  sendTest(): void {
    if (this.state.kind !== "paired" || this.state.direct !== "connected") return;
    const tests = { ...this.state.tests, sent: this.state.tests.sent + 1 };
    this.set({ ...this.state, tests });
    this.peer?.send({ type: "test", n: tests.sent });
  }

  /** Leaves on purpose, which ends the room for both devices. */
  leave(): void {
    if (this.state.kind !== "ended") this.server.send({ type: "leave" });
    this.cleanUp();
    this.set({ kind: "idle" });
  }

  /** Call when the page becomes visible or the network returns. */
  wake(): void {
    if (this.state.kind !== "idle" && this.state.kind !== "ended") this.server.checkNow();
  }

  private begin(wish: { create: true } | { join: Invite }): void {
    this.wish = wish;
    this.set({ kind: "connecting", slow: false });
    this.slowTimer = setTimeout(() => {
      if (this.state.kind === "connecting") this.set({ kind: "connecting", slow: true });
    }, SLOW_MS);
    this.server.connect();
  }

  private onOpen(): void {
    if (this.seat !== null) {
      this.rejoining = true;
      this.server.send({ type: "rejoin", ...this.seat });
    } else if (this.wish !== null && "join" in this.wish) {
      this.server.send({ type: "join", code: this.wish.join.code });
    } else {
      this.server.send({ type: "create" });
    }
  }

  private onDown(): void {
    this.rejoining = false;
    if (this.state.kind === "hosting") this.set({ ...this.state, online: false, request: null });
    // The server forgot our request, so the link will ask again by itself.
    if (this.state.kind === "asking") this.set({ kind: "connecting", slow: true });
  }

  private onMessage(message: ServerMessage): void {
    const { state } = this;
    switch (message.type) {
      case "created":
        if (state.kind !== "connecting" || this.secret === null || this.seat !== null) return this.outOfStep();
        this.seat = { code: message.code, token: message.token };
        this.server.startPings();
        return this.host(message.code_expires_in);

      case "join_waiting":
        if (state.kind !== "connecting" || this.seat !== null) return this.outOfStep();
        this.server.startPings();
        return this.set({
          kind: "asking",
          check: message.check,
          expiresAt: inSeconds(message.expires_in),
          creatorOnline: message.peer_online,
        });

      case "join_request":
        if (state.kind !== "hosting") return this.outOfStep();
        return this.set({
          ...state,
          request: {
            id: message.request_id,
            check: message.check,
            expiresAt: inSeconds(message.expires_in),
            answered: false,
          },
        });

      case "request_ended":
        // Our answer and this message can cross, so an unknown request is not an error.
        if (state.kind === "hosting" && state.request?.id === message.request_id) this.set({ ...state, request: null });
        return;

      case "joined":
        return this.onJoined(message.role, message.token);

      case "rejoined":
        return this.onRejoined(message);

      case "peer_status":
        if (state.kind === "asking") return this.set({ ...state, creatorOnline: message.online });
        if (state.kind !== "paired") return;
        this.set({ ...state, peerOnline: message.online });
        if (message.online) this.startIfNeeded();
        return;

      case "signal":
        if (state.kind !== "paired") return this.outOfStep();
        return this.onSignal(state.role, message.kind, message.data);

      case "denied":
      case "peer_left":
        return this.end(message.type);

      case "error":
        return this.onError(message.code);
    }
  }

  private onJoined(role: Role, token: string): void {
    const { state } = this;
    if (role === "creator" && state.kind === "hosting") {
      this.pair("creator", true);
      this.startAttempt();
    } else if (role === "joiner" && state.kind === "asking" && token !== "" && this.wish !== null && "join" in this.wish) {
      this.seat = { code: this.wish.join.code, token };
      this.pair("joiner", true);
      this.waitForCreator();
    } else {
      this.outOfStep();
    }
  }

  private onRejoined(message: Extract<ServerMessage, { type: "rejoined" }>): void {
    if (!this.rejoining || this.seat === null) return this.outOfStep();
    this.rejoining = false;
    this.seat = { ...this.seat, token: message.token };
    // This first ping also tells the server that the new token arrived.
    this.server.startPings();
    if (!message.paired) return this.host(message.code_expires_in);
    // "joined" may have been lost with the old connection, so the pairing can be news to us.
    if (this.state.kind === "paired") this.set({ ...this.state, peerOnline: message.peer_online });
    else this.pair(message.role, message.peer_online);
    this.startIfNeeded();
  }

  private onError(code: string): void {
    if (code === "request_gone") {
      if (this.state.kind === "hosting") this.set({ ...this.state, request: null });
    } else if (code === "silent" || code === "too_slow" || code === "server_stopping") {
      // The server closes the connection next, and the link then reconnects.
    } else if (code === "room_not_found" && this.seat !== null) {
      this.onServerGone("room_over");
    } else {
      this.end(code);
    }
  }

  /** The server no longer knows us; a direct connection that already works may carry on. */
  private onServerGone(reason: string): void {
    if (this.state.kind === "paired" && this.state.direct === "connected") {
      this.server.stop();
      this.seat = null;
      this.set({ ...this.state, peerOnline: false });
    } else {
      this.end(reason);
    }
  }

  private host(codeExpiresIn: number): void {
    if (this.seat === null || this.secret === null) return this.outOfStep();
    this.set({
      kind: "hosting",
      code: this.seat.code,
      link: inviteLink(this.deps.pageUrl, this.seat.code, this.secret),
      expiresAt: inSeconds(codeExpiresIn),
      online: true,
      request: null,
    });
  }

  private pair(role: Role, peerOnline: boolean): void {
    this.set({
      kind: "paired",
      role,
      direct: "connecting",
      verified: false,
      peerOnline,
      tests: { sent: 0, delivered: 0, received: 0 },
    });
  }

  private startIfNeeded(): void {
    const { state } = this;
    if (state.kind !== "paired" || state.direct === "connected" || !state.peerOnline) return;
    if (state.role === "creator") {
      this.failures = 0;
      this.startAttempt();
    } else {
      this.waitForCreator();
    }
  }

  private startAttempt(): void {
    clearTimeout(this.directTimer);
    this.setDirect("connecting");
    this.openPeer("creator", this.attempt + 1);
    this.peer?.start();
  }

  private waitForCreator(): void {
    clearTimeout(this.directTimer);
    this.setDirect("connecting");
    this.directTimer = setTimeout(() => this.setDirect("stuck"), JOINER_WAIT_MS);
  }

  private openPeer(role: Role, attempt: number): void {
    this.peer?.close();
    this.attempt = attempt;
    const current = () => this.peer?.attempt === attempt;
    this.peer = this.deps.createPeer({
      role,
      attempt,
      secret: this.secret,
      events: {
        signal: (kind, data) => {
          if (current()) this.server.send({ type: "signal", kind, data });
        },
        connected: (verified) => {
          if (current()) this.onConnected(verified);
        },
        message: (message) => {
          if (current()) this.onPeerMessage(message);
        },
        failed: (reason) => {
          if (current()) this.onPeerFailed(reason);
        },
      },
    });
  }

  private onSignal(role: Role, kind: SignalKind, data: string): void {
    // Only the creator offers and only the joiner answers.
    if (kind === (role === "creator" ? "offer" : "answer")) return this.outOfStep();
    let attempt: number;
    try {
      attempt = (kind === "candidate" ? parseCandidate(data) : parseDescription(data)).attempt;
    } catch {
      return this.outOfStep();
    }
    if (kind === "offer") {
      if (attempt <= this.attempt) return;
      this.waitForCreator();
      this.openPeer("joiner", attempt);
    }
    // Details of an older attempt can arrive late.
    if (this.peer?.attempt === attempt) this.peer.receive(kind, data);
  }

  private onConnected(verified: boolean): void {
    if (this.state.kind !== "paired") return;
    clearTimeout(this.directTimer);
    this.failures = 0;
    this.set({ ...this.state, direct: "connected", verified });
  }

  private onPeerMessage(message: Exclude<PeerMessage, { type: "verify" }>): void {
    if (this.state.kind !== "paired") return;
    const { tests } = this.state;
    if (message.type === "test") {
      this.peer?.send({ type: "test_ok", n: message.n });
      this.set({ ...this.state, tests: { ...tests, received: tests.received + 1 } });
    } else if (message.n <= tests.sent) {
      this.set({ ...this.state, tests: { ...tests, delivered: Math.max(tests.delivered, message.n) } });
    }
  }

  private onPeerFailed(reason: PeerFailure): void {
    this.peer = null;
    if (reason !== "unreachable") return this.end(reason);
    if (this.state.kind !== "paired") return;
    // Without the server there is no way to set up a new connection.
    if (this.seat === null) return this.end("room_over");
    if (this.state.role === "joiner") return this.waitForCreator();
    this.failures++;
    this.setDirect(this.failures >= MAX_ATTEMPTS ? "stuck" : "connecting");
    if (this.failures < MAX_ATTEMPTS) this.directTimer = setTimeout(() => this.startAttempt(), RETRY_MS);
  }

  private setDirect(direct: PairedState["direct"]): void {
    if (this.state.kind === "paired") this.set({ ...this.state, direct, verified: false });
  }

  private outOfStep(): void {
    this.end("bad_server_message");
  }

  /** Stops everything and says why; the server is told, so the other device does not wait. */
  private end(reason: string): void {
    this.server.send({ type: "leave" });
    this.cleanUp();
    this.set({ kind: "ended", reason });
  }

  private cleanUp(): void {
    clearTimeout(this.slowTimer);
    clearTimeout(this.directTimer);
    this.server.stop();
    this.peer?.close();
    this.peer = null;
    this.wish = null;
    this.seat = null;
    this.secret = null;
    this.rejoining = false;
    this.attempt = 0;
    this.failures = 0;
  }

  private set(state: SessionState): void {
    this.state = state;
    for (const listener of this.listeners) listener();
  }
}

/** Turns "seconds left" into a time on this device's clock. */
function inSeconds(seconds: number): number {
  return Date.now() + seconds * 1000;
}

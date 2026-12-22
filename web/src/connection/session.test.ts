import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { encode } from "../protocol/server";
import type { Peer, PeerOptions } from "../webrtc/peerLink";
import type { SocketLike } from "./serverLink";
import { Session } from "./session";

const token = (letter: string) => letter.repeat(26);
const code = "7KQ2M9XA";
const secret = "abcdefghijklmnopqrst-_";
const created = { type: "created", code, token: token("A"), code_expires_in: 600, room_expires_in: 1800 };
const request = { type: "join_request", request_id: token("R"), check: "042", expires_in: 60 };
const waiting = { type: "join_waiting", check: "042", expires_in: 60, peer_online: true };
const joined = (role: string) => ({ type: "joined", role, token: role === "joiner" ? token("B") : "", room_expires_in: 1700 });
const rejoined = (role: string, paired: boolean, online: boolean) => ({
  type: "rejoined", role, token: token("N"), paired, peer_online: online, code_expires_in: 500, room_expires_in: 1600,
});
const offer = (attempt: number) => ({ type: "signal", kind: "offer", data: JSON.stringify({ attempt, sdp: "v=0" }) });

class FakeSocket implements SocketLike {
  onopen: (() => void) | null = null;
  onmessage: ((event: { data: unknown }) => void) | null = null;
  onclose: (() => void) | null = null;
  sent: { type: string }[] = [];
  closed = false;
  send(data: string) {
    const { v, ...message } = JSON.parse(data) as { v: number; type: string };
    expect(v).toBe(1);
    this.sent.push(message);
  }
  close() {
    this.closed = true;
  }
}

class FakePeer implements Peer {
  readonly attempt: number;
  started = false;
  closed = false;
  received: string[] = [];
  sent: object[] = [];
  constructor(readonly options: PeerOptions) {
    this.attempt = options.attempt;
  }
  start() {
    this.started = true;
  }
  receive(kind: string) {
    this.received.push(kind);
  }
  send(message: object) {
    this.sent.push(message);
  }
  close() {
    this.closed = true;
  }
}

function setUp() {
  const sockets: FakeSocket[] = [];
  const peers: FakePeer[] = [];
  const session = new Session({
    pageUrl: "https://droplink.example/",
    openSocket: () => {
      const socket = new FakeSocket();
      sockets.push(socket);
      return socket;
    },
    createPeer: (options) => {
      const peer = new FakePeer(options);
      peers.push(peer);
      return peer;
    },
  });
  const last = <T>(list: T[]): T => {
    const item = list[list.length - 1];
    if (item === undefined) throw new Error("nothing there yet");
    return item;
  };
  return {
    session,
    sockets,
    peers,
    socket: () => last(sockets),
    peer: () => last(peers),
    open: () => last(sockets).onopen?.(),
    server: (message: { type: string }) => last(sockets).onmessage?.({ data: encode(message) }),
    drop: () => last(sockets).onclose?.(),
    types: () => last(sockets).sent.map((message) => message.type),
    state: () => session.getState(),
  };
}

type Setup = ReturnType<typeof setUp>;

function pairAs(role: "creator" | "joiner"): Setup {
  const t = setUp();
  if (role === "creator") t.session.create();
  else t.session.join({ code, secret });
  t.open();
  if (role === "creator") {
    t.server(created);
    t.server(request);
    t.session.answer("approve");
  } else {
    t.server(waiting);
  }
  t.server(joined(role));
  return t;
}

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe("creating", () => {
  it("shares a link, asks before letting anyone in, and starts the direct connection", () => {
    const t = setUp();
    t.session.create();
    expect(t.state()).toEqual({ kind: "connecting", slow: false });
    vi.advanceTimersByTime(3000);
    expect(t.state()).toEqual({ kind: "connecting", slow: true });
    t.open();
    t.server(created);
    expect(t.state()).toMatchObject({ kind: "hosting", code, online: true, request: null });
    const state = t.state();
    expect(state.kind === "hosting" && state.link).toMatch(/^https:\/\/droplink\.example\/#7KQ2M9XA\.[\w-]{22}$/);
    // The secret must never go to the server.
    expect(JSON.stringify(t.socket().sent)).not.toContain(state.kind === "hosting" ? state.link.slice(-22) : "");

    t.server(request);
    expect(t.peers).toHaveLength(0);
    t.session.answer("approve");
    t.session.answer("approve");
    expect(t.types()).toEqual(["create", "ping", "approve"]);
    t.server(joined("creator"));
    expect(t.peer()).toMatchObject({ attempt: 1, started: true });
    t.peer().options.events.connected(true);
    expect(t.state()).toMatchObject({ kind: "paired", direct: "connected", verified: true });
  });

  it("removes a request that ended, and ignores news about older ones", () => {
    const t = setUp();
    t.session.create();
    t.open();
    t.server(created);
    t.server(request);
    t.server({ type: "request_ended", request_id: token("Z") } as { type: string });
    expect(t.state()).toMatchObject({ request: { check: "042" } });
    t.server({ type: "request_ended", request_id: token("R") } as { type: string });
    expect(t.state()).toMatchObject({ request: null });
  });

  it("keeps the room when the phone switches app", () => {
    const t = setUp();
    t.session.create();
    t.open();
    t.server(created);
    const before = t.state();
    t.drop();
    expect(t.state()).toMatchObject({ kind: "hosting", online: false });
    vi.advanceTimersByTime(10_000);
    expect(t.sockets).toHaveLength(2);
    t.open();
    expect(t.socket().sent).toEqual([{ type: "rejoin", code, token: token("A") }]);
    t.server(rejoined("creator", false, false));
    // The ping confirms the new token to the server.
    expect(t.types()).toEqual(["rejoin", "ping"]);
    expect(t.state()).toMatchObject({ kind: "hosting", online: true, link: before.kind === "hosting" && before.link });
    t.drop();
    vi.advanceTimersByTime(10_000);
    t.open();
    expect(t.socket().sent).toEqual([{ type: "rejoin", code, token: token("N") }]);
  });

  it("learns after a drop that it was already paired", () => {
    const t = setUp();
    t.session.create();
    t.open();
    t.server(created);
    t.server(request);
    t.session.answer("approve");
    t.drop();
    vi.advanceTimersByTime(10_000);
    t.open();
    t.server(rejoined("creator", true, true));
    expect(t.state()).toMatchObject({ kind: "paired", role: "creator" });
    expect(t.peer().started).toBe(true);
  });
});

describe("joining", () => {
  it("asks again by itself after a drop", () => {
    const t = setUp();
    t.session.join({ code, secret });
    t.open();
    t.server(waiting);
    expect(t.state()).toMatchObject({ kind: "asking", check: "042" });
    t.drop();
    vi.advanceTimersByTime(10_000);
    t.open();
    expect(t.socket().sent).toEqual([{ type: "join", code }]);
  });

  it("never starts an attempt, and follows only the newest offer", () => {
    const t = pairAs("joiner");
    expect(t.peers).toHaveLength(0);
    t.server(offer(1));
    expect(t.peer()).toMatchObject({ attempt: 1, started: false, received: ["offer"] });
    t.server(offer(2));
    expect(t.peers[0]?.closed).toBe(true);
    t.server(offer(1));
    expect(t.peers).toHaveLength(2);
    // The old attempt can no longer change anything.
    t.peers[0]?.options.events.connected(true);
    expect(t.state()).toMatchObject({ direct: "connecting" });
  });

  it("ends when refused", () => {
    const t = setUp();
    t.session.join({ code, secret: null });
    t.open();
    t.server(waiting);
    t.server({ type: "denied" });
    expect(t.state()).toEqual({ kind: "ended", reason: "denied" });
  });
});

describe("the direct connection", () => {
  it("stops everything when the keys do not match", () => {
    const t = pairAs("creator");
    t.peer().options.events.failed("key_mismatch");
    expect(t.state()).toEqual({ kind: "ended", reason: "key_mismatch" });
    expect(t.types()).toContain("leave");
    expect(t.socket().closed).toBe(true);
  });

  it("tries three times, then waits for the person", () => {
    const t = pairAs("creator");
    for (let i = 1; i <= 3; i++) {
      expect(t.peers).toHaveLength(i);
      t.peer().options.events.failed("unreachable");
      vi.advanceTimersByTime(1000);
    }
    expect(t.peers).toHaveLength(3);
    expect(t.state()).toMatchObject({ direct: "stuck" });
    t.session.retryDirect();
    expect(t.peer()).toMatchObject({ attempt: 4, started: true });
  });

  it("starts again when the other device returns, unless it still works", () => {
    const t = pairAs("creator");
    t.server({ type: "peer_status", online: false } as { type: string });
    t.server({ type: "peer_status", online: true } as { type: string });
    expect(t.peers).toHaveLength(2);
    t.peer().options.events.connected(false);
    t.server({ type: "peer_status", online: true } as { type: string });
    expect(t.peers).toHaveLength(2);
  });

  it("outlives a server restart, but cannot be rebuilt after it", () => {
    const t = pairAs("creator");
    t.peer().options.events.connected(true);
    t.drop();
    vi.advanceTimersByTime(10_000);
    t.open();
    t.server({ type: "error", code: "room_not_found", conn_id: "x" } as { type: string });
    expect(t.state()).toMatchObject({ kind: "paired", direct: "connected", verified: true });
    t.peer().options.events.failed("unreachable");
    expect(t.state()).toEqual({ kind: "ended", reason: "room_over" });
  });

  it("counts test messages both ways", () => {
    const t = pairAs("creator");
    t.session.sendTest();
    expect(t.peer().sent).toEqual([]);
    t.peer().options.events.connected(true);
    t.session.sendTest();
    t.peer().options.events.message({ type: "test_ok", n: 9 });
    expect(t.state()).toMatchObject({ tests: { sent: 1, delivered: 0 } });
    t.peer().options.events.message({ type: "test_ok", n: 1 });
    t.peer().options.events.message({ type: "test", n: 1 });
    expect(t.state()).toMatchObject({ tests: { sent: 1, delivered: 1, received: 1 } });
    expect(t.peer().sent).toEqual([{ type: "test", n: 1 }, { type: "test_ok", n: 1 }]);
  });
});

describe("a server that misbehaves", () => {
  it.each([
    ["a pairing nobody approved", joined("creator")],
    ["a request before there is a room", request],
    ["connection details before pairing", offer(1)],
    ["a second room", { ...created, code: "00000000" }],
  ])("is cut off for %s", (name, message) => {
    const t = setUp();
    t.session.create();
    t.open();
    if (name === "a second room") t.server(created);
    t.server(message);
    expect(t.state()).toEqual({ kind: "ended", reason: "bad_server_message" });
  });

  it("is cut off for an offer sent to the creator, or junk", () => {
    const first = pairAs("creator");
    first.server(offer(5));
    expect(first.state()).toEqual({ kind: "ended", reason: "bad_server_message" });
    const second = pairAs("joiner");
    second.socket().onmessage?.({ data: "junk" });
    expect(second.state()).toEqual({ kind: "ended", reason: "bad_server_message" });
  });
});

describe("staying connected", () => {
  it("reconnects when a ping gets no answer", () => {
    const t = pairAs("creator");
    vi.advanceTimersByTime(4999);
    expect(t.sockets).toHaveLength(1);
    vi.advanceTimersByTime(10_000);
    expect(t.sockets).toHaveLength(2);
    expect(t.sockets[0]?.closed).toBe(true);
  });

  it("stays when pings are answered", () => {
    const t = pairAs("creator");
    for (let i = 0; i < 10; i++) {
      t.server({ type: "pong" });
      vi.advanceTimersByTime(25_000);
    }
    expect(t.sockets).toHaveLength(1);
  });

  it("gives up on a server that never answers", () => {
    const t = setUp();
    t.session.create();
    vi.advanceTimersByTime(300_000);
    expect(t.state()).toEqual({ kind: "ended", reason: "unreachable" });
    expect(t.sockets).toHaveLength(10);
  });

  it("leaves nothing running after leaving", () => {
    const t = pairAs("creator");
    t.session.leave();
    expect(t.types()).toContain("leave");
    expect(t.state()).toEqual({ kind: "idle" });
    expect(t.peer().closed).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });
});

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { toBase64Url } from "../protocol/base64url";
import type { FileMessage } from "../protocol/peer";
import { parsePeerMessage } from "../protocol/peer";
import { encode, type Role } from "../protocol/server";
import { BadMessage } from "../protocol/shape";
import { CHUNK_BYTES, PAUSE_ABOVE, Transfer, type Wire } from "./transfer";

type Item = FileMessage | Uint8Array<ArrayBuffer>;

/** One device whose outgoing messages wait in a list until the test delivers them. */
class Device implements Wire {
  out: Item[] = [];
  waiting = 0;
  readonly transfer = new Transfer(() => undefined);
  constructor(readonly role: Role) {}
  send(message: FileMessage) {
    this.out.push(message);
  }
  sendChunk(chunk: Uint8Array<ArrayBuffer>) {
    this.out.push(chunk);
  }
  buffered() {
    return this.waiting;
  }
  get slot() {
    return this.transfer.state().slot;
  }
  get last() {
    return this.transfer.state().last;
  }
}

// Taken before the clock is faked: hashing and reading files need real time.
const realTimeout = setTimeout;
const tick = () => new Promise<void>((resolve) => realTimeout(resolve, 1));
const settle = () => vi.advanceTimersByTimeAsync(0);
const sha = async (data: BufferSource) => new Uint8Array(await crypto.subtle.digest("SHA-256", data));
const types = (device: Device) => device.out.map((item) => (item instanceof Uint8Array ? "chunk" : item.type));

function deliverOne(from: Device, to: Device): void {
  const item = from.out.shift();
  if (item === undefined) throw new Error("nothing to deliver");
  if (item instanceof Uint8Array) to.transfer.onChunk(item.buffer);
  else {
    const message = parsePeerMessage(encode(item));
    if (message.type !== "verify") to.transfer.onMessage(message);
  }
}

/** Delivers everything both ways until nothing moves. */
async function run(a: Device, b: Device): Promise<void> {
  for (let quiet = 0; quiet < 20; ) {
    quiet++;
    for (const [from, to] of [[a, b], [b, a]] as const) {
      while (from.out.length > 0) {
        deliverOne(from, to);
        quiet = 0;
      }
    }
    // Hashing finishes outside the fake clock.
    await tick();
  }
}

function pair() {
  const creator = new Device("creator");
  const joiner = new Device("joiner");
  creator.transfer.connect("creator", creator);
  joiner.transfer.connect("joiner", joiner);
  return { creator, joiner };
}

const fileOf = (bytes: Uint8Array<ArrayBuffer>, name = "a.txt") => new File([bytes], name);
const small = (name?: string) => fileOf(new Uint8Array(100).fill(7), name);

async function accept(device: Device) {
  await vi.advanceTimersByTimeAsync(1000);
  device.transfer.accept();
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
});
afterEach(() => {
  vi.useRealTimers();
});

describe("sending a file", () => {
  it.each([1, CHUNK_BYTES - 1, CHUNK_BYTES, CHUNK_BYTES + 1, 3_000_001])("delivers %i bytes unchanged", async (size) => {
    const { creator, joiner } = pair();
    const bytes = Uint8Array.from({ length: size }, (_, i) => (i * 31) % 251);
    creator.transfer.send(fileOf(bytes, "pho\u202Eto.jpg"));
    await run(creator, joiner);
    expect(joiner.slot).toMatchObject({ kind: "incoming", name: "photo.jpg", size, ready: false });
    expect(creator.slot).toMatchObject({ kind: "offered", name: "photo.jpg" });
    await accept(joiner);
    await run(creator, joiner);
    expect(creator.last).toMatchObject({ result: "sent" });
    const { received } = joiner.transfer.state();
    expect(received).toMatchObject({ name: "photo.jpg", size });
    const blob = await (await fetch(received?.url ?? "")).arrayBuffer();
    expect(await sha(blob)).toEqual(await sha(bytes));
  });

  it("moves no data before accept, and ignores a tap in the first second", async () => {
    const { creator, joiner } = pair();
    creator.transfer.send(small());
    await run(creator, joiner);
    await vi.advanceTimersByTimeAsync(999);
    joiner.transfer.accept();
    expect(joiner.out).toEqual([]);
    await run(creator, joiner);
    expect(creator.slot.kind).toBe("offered");
    await vi.advanceTimersByTimeAsync(1);
    joiner.transfer.accept();
    expect(types(joiner)).toEqual(["accept"]);
  });

  it("starts the wait again when the offer is swapped", async () => {
    const { creator, joiner } = pair();
    creator.transfer.send(small("good.txt"));
    await run(creator, joiner);
    await vi.advanceTimersByTimeAsync(900);
    creator.transfer.cancel();
    creator.transfer.send(small("bad.exe"));
    await run(creator, joiner);
    await vi.advanceTimersByTimeAsync(900);
    expect(joiner.slot).toMatchObject({ kind: "incoming", name: "bad.exe", ready: false });
  });

  it("pauses while the buffer is full", async () => {
    const { creator, joiner } = pair();
    creator.transfer.send(fileOf(new Uint8Array(100_000)));
    await run(creator, joiner);
    await accept(joiner);
    creator.waiting = PAUSE_ABOVE;
    await run(creator, joiner);
    expect(joiner.slot).toMatchObject({ kind: "receiving", percent: 0 });
    creator.waiting = 0;
    creator.transfer.onDrained();
    await run(creator, joiner);
    expect(creator.last?.result).toBe("sent");
  });

  it("refuses empty and oversized files before offering", () => {
    const { creator } = pair();
    creator.transfer.send(fileOf(new Uint8Array(0)));
    expect(creator.last?.result).toBe("empty");
    const huge = small();
    Object.defineProperty(huge, "size", { value: 50_000_001 });
    creator.transfer.send(huge);
    expect(creator.last?.result).toBe("too_big");
    expect(creator.out).toEqual([]);
  });

  it("tells both sides when the file cannot be read any more", async () => {
    const { creator, joiner } = pair();
    const file = small();
    creator.transfer.send(file);
    await run(creator, joiner);
    file.slice = () => new Blob([]);
    await accept(joiner);
    await run(creator, joiner);
    expect(creator.last?.result).toBe("read_failed");
    expect(joiner.last?.result).toBe("read_failed");
  });

  it("can be refused, then sends another file", async () => {
    const { creator, joiner } = pair();
    creator.transfer.send(small());
    await run(creator, joiner);
    joiner.transfer.cancel();
    await run(creator, joiner);
    expect(creator.last?.result).toBe("refused");
    joiner.transfer.send(small("b.txt"));
    await run(creator, joiner);
    expect(creator.slot).toMatchObject({ kind: "incoming", name: "b.txt" });
  });
});

describe("messages that cross", () => {
  it("gives the creator's offer the first turn, then the joiner's", async () => {
    const { creator, joiner } = pair();
    creator.transfer.send(small("creator.txt"));
    joiner.transfer.send(small("joiner.txt"));
    for (let i = 0; i < 5; i++) await tick();
    expect([types(creator), types(joiner)]).toEqual([["offer"], ["offer"]]);
    deliverOne(joiner, creator);
    expect(creator.slot).toMatchObject({ kind: "offered", name: "creator.txt" });
    expect(types(creator)).toEqual(["offer"]);
    await run(creator, joiner);
    expect(joiner.slot).toMatchObject({ kind: "incoming", name: "creator.txt" });
    await accept(joiner);
    await run(creator, joiner);
    expect(creator.slot).toMatchObject({ kind: "incoming", name: "joiner.txt" });
    await accept(creator);
    await run(creator, joiner);
    expect(joiner.last?.result).toBe("sent");
  });

  it("drops chunks that were on their way when the receiver cancelled", async () => {
    const { creator, joiner } = pair();
    creator.transfer.send(fileOf(new Uint8Array(100_000)));
    await run(creator, joiner);
    await accept(joiner);
    deliverOne(joiner, creator);
    while (types(creator).length < 7) await tick();
    deliverOne(creator, joiner);
    joiner.transfer.cancel();
    expect(joiner.slot.kind).toBe("stopping");
    await run(creator, joiner);
    expect(joiner.last?.result).toBe("you_stopped");
    expect(creator.last?.result).toBe("they_stopped");
    expect(joiner.transfer.state().received).toBeNull();
  });

  it("sends nothing more after the sender cancelled", async () => {
    const { creator, joiner } = pair();
    creator.transfer.send(small());
    await run(creator, joiner);
    creator.waiting = PAUSE_ABOVE;
    await accept(joiner);
    await run(creator, joiner);
    creator.transfer.cancel();
    creator.waiting = 0;
    creator.transfer.onDrained();
    for (let i = 0; i < 5; i++) await tick();
    expect(types(creator)).toEqual(["cancel"]);
  });

  it("says so when a cancelled file had already arrived", async () => {
    const { creator, joiner } = pair();
    creator.transfer.send(small());
    await run(creator, joiner);
    await accept(joiner);
    deliverOne(joiner, creator);
    while (creator.out.length === 0) await tick();
    deliverOne(creator, joiner);
    while (joiner.out.length === 0) await tick();
    creator.transfer.cancel();
    await run(creator, joiner);
    expect(creator.last?.result).toBe("arrived_anyway");
    expect(joiner.transfer.state().received).not.toBeNull();
  });
});

describe("a dropped connection", () => {
  it("throws away a half-finished file, and offers a waiting one again", async () => {
    const { creator, joiner } = pair();
    creator.transfer.send(small());
    await run(creator, joiner);
    creator.transfer.disconnect();
    joiner.transfer.disconnect();
    expect(joiner.slot.kind).toBe("free");
    expect(creator.transfer.state().next).toMatchObject({ name: "a.txt" });
    creator.transfer.connect("creator", creator);
    joiner.transfer.connect("joiner", joiner);
    await run(creator, joiner);
    await accept(joiner);
    deliverOne(joiner, creator);
    creator.transfer.disconnect();
    joiner.transfer.disconnect();
    expect(creator.last).toMatchObject({ result: "interrupted", file: { name: "a.txt" } });
    expect(joiner.last).toMatchObject({ result: "interrupted", file: null });
  });

  it("keeps a finished file until everything is forgotten", async () => {
    const { creator, joiner } = pair();
    creator.transfer.send(small());
    await run(creator, joiner);
    await accept(joiner);
    await run(creator, joiner);
    joiner.transfer.stop();
    expect(joiner.transfer.state().received).not.toBeNull();
    joiner.transfer.reset();
    expect(joiner.transfer.state().received).toBeNull();
  });
});

describe("a hostile sender", () => {
  const sha256 = "A".repeat(43);
  const offer = (id: number, size = 20_000): FileMessage => ({ type: "offer", id, name: "a.txt", size, sha256 });
  const chunk = (number: number, length: number) => {
    const bytes = new Uint8Array(4 + length);
    new DataView(bytes.buffer).setUint32(0, number);
    return bytes.buffer;
  };
  const receiving = async (size?: number) => {
    const { joiner } = pair();
    joiner.transfer.onMessage(offer(1, size));
    await accept(joiner);
    joiner.out = [];
    return joiner;
  };

  it.each<[string, (t: Transfer) => void]>([
    ["a second first chunk", (t) => [chunk(0, 16_000), chunk(0, 4_000)].forEach((c) => t.onChunk(c))],
    ["a skipped chunk", (t) => t.onChunk(chunk(1, 16_000))],
    ["a short chunk", (t) => t.onChunk(chunk(0, 15_999))],
    ["a chunk with no data", (t) => t.onChunk(chunk(0, 0))],
    ["a chunk without a whole number", (t) => t.onChunk(new ArrayBuffer(3))],
    ["one byte over the declared size", (t) => [chunk(0, 16_000), chunk(1, 4_001)].forEach((c) => t.onChunk(c))],
    ["a chunk after the last one", (t) => [chunk(0, 16_000), chunk(1, 4_000), chunk(2, 1)].forEach((c) => t.onChunk(c))],
    ["too much after our cancel", (t) => {
      t.cancel();
      [chunk(0, 16_000), chunk(1, 4_000), chunk(2, 16_000)].forEach((c) => t.onChunk(c));
    }],
    ["an offer during a transfer", (t) => t.onMessage(offer(3))],
    ["an old transfer number", (t) => t.onMessage(offer(1))],
    ["our transfer number", (t) => t.onMessage(offer(2))],
    ["accepting its own offer", (t) => t.onMessage({ type: "accept", id: 1 })],
    ["finishing its own file", (t) => t.onMessage({ type: "complete", id: 1 })],
    ["cancelling something never offered", (t) => t.onMessage({ type: "cancel", id: 3, reason: "stopped" })],
    ["answering an offer we never made", (t) => t.onMessage({ type: "accept", id: 2 })],
  ])("is cut off for %s", async (_, attack) => {
    const joiner = await receiving();
    expect(() => attack(joiner.transfer)).toThrow(BadMessage);
  });

  it("is cut off for data before accept", () => {
    const { joiner } = pair();
    expect(() => joiner.transfer.onChunk(chunk(0, 100))).toThrow(BadMessage);
    joiner.transfer.onMessage(offer(1));
    expect(() => joiner.transfer.onChunk(chunk(0, 16_000))).toThrow(BadMessage);
  });

  it("is cut off at the 11th offer in a minute", () => {
    const { joiner } = pair();
    for (let i = 0; i < 10; i++) {
      joiner.transfer.onMessage(offer(1 + i * 2));
      joiner.transfer.onMessage({ type: "cancel", id: 1 + i * 2, reason: "stopped" });
    }
    expect(() => joiner.transfer.onMessage(offer(21))).toThrow(BadMessage);
  });

  it("gets nothing kept when the hash does not match", async () => {
    const joiner = await receiving(100);
    joiner.transfer.onChunk(chunk(0, 100));
    while (joiner.out.length === 0) await tick();
    expect(joiner.out).toEqual([{ type: "cancel", id: 1, reason: "damaged" }]);
    joiner.transfer.onMessage({ type: "cancel", id: 1, reason: "stopped" });
    expect(joiner.last?.result).toBe("damaged");
    expect(joiner.transfer.state().received).toBeNull();
  });

  it.each<[string, FileMessage]>([
    ["reusing an old number", offer(1)],
    ["accepting its own ended offer", { type: "accept", id: 1 }],
  ])("is cut off for %s when nothing is going on", (_, message) => {
    const { joiner } = pair();
    joiner.transfer.onMessage(offer(1));
    joiner.transfer.onMessage({ type: "cancel", id: 1, reason: "stopped" });
    expect(() => joiner.transfer.onMessage(message)).toThrow(BadMessage);
  });

  it("is cut off for empty chunks after the last byte", async () => {
    const joiner = await receiving(16_000);
    joiner.transfer.cancel();
    joiner.transfer.onChunk(chunk(0, 16_000));
    expect(() => joiner.transfer.onChunk(chunk(1, 0))).toThrow(BadMessage);
  });

  it("cannot choose the name a file is saved under", async () => {
    const { joiner } = pair();
    const digest = await sha(new Uint8Array(100));
    joiner.transfer.onMessage({ type: "offer", id: 1, name: "../a\u202Egpj.exe", size: 100, sha256: toBase64Url(digest) });
    await accept(joiner);
    joiner.transfer.onChunk(chunk(0, 100));
    while (joiner.transfer.state().received === null) await tick();
    expect(joiner.transfer.state().received?.name).toBe("_agpj.exe");
  });

  it("cannot say a file arrived while it is still being sent", async () => {
    const { creator, joiner } = pair();
    creator.transfer.send(small());
    await run(creator, joiner);
    creator.waiting = PAUSE_ABOVE;
    await accept(joiner);
    await run(creator, joiner);
    expect(() => creator.transfer.onMessage({ type: "complete", id: 1 })).toThrow(BadMessage);
  });

  it("cannot end a transfer early as the receiver", async () => {
    const { creator, joiner } = pair();
    creator.transfer.send(small());
    await run(creator, joiner);
    expect(() => creator.transfer.onMessage({ type: "complete", id: 1 })).toThrow(BadMessage);
  });
});

it("never makes more offers than the other side allows", async () => {
  const { creator, joiner } = pair();
  for (let i = 0; i < 11; i++) {
    creator.transfer.send(small());
    await run(creator, joiner);
    creator.transfer.cancel();
    await run(creator, joiner);
  }
  expect(creator.last?.result).toBe("too_many");
  await settle();
});

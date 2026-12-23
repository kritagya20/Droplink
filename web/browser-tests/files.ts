// Sends real files over real WebRTC connections, honestly and dishonestly.
// Open /browser-tests/ on the dev server. Never part of the public build.
import type { FileMessage } from "../src/protocol/peer";
import type { Role } from "../src/protocol/server";
import { Transfer } from "../src/transfer/transfer";
import { newSecret } from "../src/webrtc/keyCheck";
import { PeerLink, type PeerEvents } from "../src/webrtc/peerLink";

const until = async (what: string, done: () => boolean, ms = 60_000) => {
  const end = performance.now() + ms;
  while (!done()) {
    if (performance.now() > end) throw new Error(`timed out: ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
};

/** Two linked browsers' worth of code; the sender's messages can be replaced by an attacker. */
async function open(hostile = false) {
  const secret = newSecret();
  const sender = new Transfer(() => undefined);
  const receiver = new Transfer(() => undefined);
  const seen = { cutOff: "", receivedBytes: 0, mostBuffered: 0, fromReceiver: [] as FileMessage[] };
  const links = {} as Record<Role, PeerLink>;
  const make = (role: Role, other: Role, transfer: Transfer) => {
    const events: PeerEvents = {
      signal: (kind, data) => links[other].receive(kind, data),
      connected: () => transfer.connect(role, links[role]),
      message: (message) => {
        if (role === "creator") seen.fromReceiver.push(message);
        // An attacker does not follow the rules, so nothing on its side may hang up.
        if (role === "joiner" || !hostile) transfer.onMessage(message);
      },
      chunk: (data) => {
        seen.receivedBytes += data.byteLength - 4;
        seen.mostBuffered = Math.max(seen.mostBuffered, links.creator.buffered());
        transfer.onChunk(data);
      },
      drained: () => transfer.onDrained(),
      failed: (reason) => {
        if (role === "joiner") seen.cutOff = reason;
        transfer.disconnect();
      },
    };
    return new PeerLink({ role, attempt: 1, secret, mustVerify: false, events });
  };
  let ready = 0;
  const connect = Transfer.prototype.connect;
  for (const transfer of [sender, receiver]) {
    transfer.connect = function (...args) {
      ready++;
      connect.apply(this, args);
    };
  }
  links.joiner = make("joiner", "creator", receiver);
  links.creator = make("creator", "joiner", sender);
  links.creator.start();
  await until("connecting", () => ready === 2);
  const accept = async () => {
    await until("an offer", () => {
      const { slot } = receiver.state();
      return slot.kind === "incoming" && slot.ready;
    });
    receiver.accept();
  };
  const close = () => {
    links.creator.close();
    links.joiner.close();
  };
  return { sender, receiver, attacker: links.creator, seen, accept, close };
}

function bytesOf(size: number): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(size);
  for (let i = 0; i < size; i += 65_536) crypto.getRandomValues(bytes.subarray(i, Math.min(size, i + 65_536)));
  return bytes;
}

const chunk = (number: number, length = 16_000) => {
  const bytes = new Uint8Array(4 + length);
  new DataView(bytes.buffer).setUint32(0, number);
  return bytes;
};
const offer = (size: number): FileMessage => ({ type: "offer", id: 1, name: "a.txt", size, sha256: "A".repeat(43) });

const tests: Record<string, () => Promise<{ ok: boolean; detail: string }>> = {
  "50 MB arrives unchanged": async () => {
    const t = await open();
    const bytes = bytesOf(50_000_000);
    t.sender.send(new File([bytes], "big.bin"));
    await t.accept();
    const start = performance.now();
    await until("the file", () => t.sender.state().last !== null);
    const seconds = (performance.now() - start) / 1000;
    const { received } = t.receiver.state();
    const got = new Uint8Array(await (await fetch(received?.url ?? "")).arrayBuffer());
    const same = got.length === bytes.length && got.every((byte, i) => byte === bytes[i]);
    t.close();
    return {
      ok: same && t.sender.state().last?.result === "sent" && t.seen.mostBuffered <= 1_100_000,
      detail: `${seconds.toFixed(1)} s, at most ${t.seen.mostBuffered} bytes waiting`,
    };
  },
  "sender declares 1 MB and keeps sending": async () => {
    const t = await open(true);
    t.attacker.send(offer(1_000_000));
    await t.accept();
    for (let i = 0; i < 625; i++) t.attacker.sendChunk(chunk(i));
    await until("the cut-off", () => t.seen.cutOff !== "", 10_000);
    t.close();
    // All of the declared 1 MB (62.5 chunks) may arrive; the first wrong chunk closes the connection.
    const { receivedBytes, cutOff } = t.seen;
    const ok = cutOff === "bad_message" && receivedBytes > 990_000 && receivedBytes <= 1_016_000;
    return { ok: ok && t.receiver.state().received === null, detail: `${t.seen.cutOff} after ${t.seen.receivedBytes} bytes` };
  },
  "sender sends before accept": async () => {
    const t = await open(true);
    t.attacker.send(offer(1_000_000));
    t.attacker.sendChunk(chunk(0));
    await until("the cut-off", () => t.seen.cutOff !== "", 10_000);
    t.close();
    return { ok: t.seen.cutOff === "bad_message", detail: t.seen.cutOff };
  },
  "sender lies about the hash": async () => {
    const t = await open(true);
    t.attacker.send(offer(32_000));
    await t.accept();
    [0, 1].forEach((i) => t.attacker.sendChunk(chunk(i)));
    await until("the answer", () => t.receiver.state().slot.kind === "stopping", 10_000);
    t.close();
    return { ok: t.receiver.state().received === null, detail: "thrown away" };
  },
  "receiver cancels in the middle, then another file works": async () => {
    const t = await open();
    t.sender.send(new File([bytesOf(20_000_000)], "one.bin"));
    await t.accept();
    await until("some progress", () => {
      const { slot } = t.receiver.state();
      return slot.kind === "receiving" && slot.percent >= 10;
    });
    t.receiver.cancel();
    await until("both free", () => t.receiver.state().slot.kind === "free" && t.sender.state().slot.kind === "free");
    const results = [t.receiver.state().last?.result, t.sender.state().last?.result].join(", ");
    t.sender.send(new File([bytesOf(1_000)], "two.bin"));
    await t.accept();
    await until("the second file", () => t.receiver.state().received !== null);
    t.close();
    return { ok: results === "you_stopped, they_stopped" && t.seen.cutOff === "", detail: results };
  },
};

async function runAll(): Promise<void> {
  const lines: string[] = [];
  let failures = 0;
  for (const [name, test] of Object.entries(tests)) {
    let result: { ok: boolean; detail: string };
    try {
      result = await test();
    } catch (err: unknown) {
      result = { ok: false, detail: String(err) };
    }
    if (!result.ok) failures++;
    lines.push(`${result.ok ? "ok  " : "FAIL"} ${name}: ${result.detail}`);
  }
  lines.push(failures === 0 ? "ALL PASSED" : `${failures} FAILED`);
  const output = document.getElementById("fileResults");
  if (output !== null) output.textContent = lines.join("\n");
}

void runAll();

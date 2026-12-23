// Runs the key check on real WebRTC connections, with a real attacker in the middle.
// Open /browser-tests/ on the dev server. Never part of the public build.
import type { Role, SignalKind } from "../src/protocol/server";
import { newSecret } from "../src/webrtc/keyCheck";
import { newConnection, PeerLink } from "../src/webrtc/peerLink";

type Outcome = string;
type Carry = (kind: SignalKind, data: string) => void;

/** Connects two PeerLinks through "network" and reports how each side ended. */
async function connect(
  secrets: { creator: string; joiner: string | null },
  network: (toCreator: Carry, toJoiner: Carry) => { fromCreator: Carry; fromJoiner: Carry },
  mustVerify = false,
): Promise<Record<Role, Outcome>> {
  const outcomes: Partial<Record<Role, Outcome>> = {};
  const links: Partial<Record<Role, PeerLink>> = {};
  const wires = network(
    (kind, data) => links.creator?.receive(kind, data),
    (kind, data) => links.joiner?.receive(kind, data),
  );
  await new Promise<void>((resolve) => {
    const ended = (role: Role, outcome: Outcome) => {
      outcomes[role] ??= outcome;
      if (outcomes.creator !== undefined && outcomes.joiner !== undefined) resolve();
    };
    const make = (role: Role, signal: Carry) =>
      new PeerLink({
        role,
        attempt: 1,
        secret: secrets[role],
        mustVerify,
        events: {
          signal,
          connected: (verified) => ended(role, verified ? "verified" : "not verified"),
          message: () => undefined,
          chunk: () => undefined,
          drained: () => undefined,
          failed: (reason) => ended(role, reason),
        },
      });
    links.joiner = make("joiner", wires.fromJoiner);
    links.creator = make("creator", wires.fromCreator);
    links.creator.start();
  });
  links.creator?.close();
  links.joiner?.close();
  return { creator: outcomes.creator ?? "", joiner: outcomes.joiner ?? "" };
}

/** An honest server passes everything on. */
const honest = (toCreator: Carry, toJoiner: Carry) => ({ fromCreator: toJoiner, fromJoiner: toCreator });

/** A dishonest server that only replaces the key in the text it passes on. */
const swapsKey = (toCreator: Carry, toJoiner: Carry) => {
  const swap = (data: string) => data.replace(/(sha-256 )(..:..)/i, "$100:00");
  return {
    fromCreator: (kind: SignalKind, data: string) => toJoiner(kind, swap(data)),
    fromJoiner: (kind: SignalKind, data: string) => toCreator(kind, swap(data)),
  };
};

/** A dishonest server that connects to both sides itself and reads everything in between. */
const inTheMiddle = (read: string[], change: (text: string) => string) => (toCreator: Carry, toJoiner: Carry) => {
  const end = (carry: Carry) => {
    const connection = newConnection();
    const channel = connection.createDataChannel("droplink", { negotiated: true, id: 0 });
    const early: RTCIceCandidateInit[] = [];
    connection.onicecandidate = ({ candidate }) => {
      if (candidate === null || candidate.candidate === "") return;
      const { candidate: text, sdpMid, sdpMLineIndex, usernameFragment } = candidate;
      carry("candidate", JSON.stringify({ attempt: 1, candidate: text, mid: sdpMid, line: sdpMLineIndex, ufrag: usernameFragment }));
    };
    const describe = async (type: "offer" | "answer", sdp: string) => {
      await connection.setRemoteDescription({ type, sdp });
      for (const candidate of early.splice(0)) await connection.addIceCandidate(candidate);
    };
    const speak = async (type: "offer" | "answer") => {
      await connection.setLocalDescription();
      carry(type, JSON.stringify({ attempt: 1, sdp: connection.localDescription?.sdp }));
    };
    const add = async (data: string) => {
      const c = JSON.parse(data) as { candidate: string; mid: string; line: number };
      const candidate = { candidate: c.candidate, sdpMid: c.mid, sdpMLineIndex: c.line };
      if (connection.remoteDescription === null) early.push(candidate);
      else await connection.addIceCandidate(candidate);
    };
    return { channel, describe, speak, add };
  };
  const left = end(toCreator);
  const right = end(toJoiner);
  const pipe = (from: RTCDataChannel, to: RTCDataChannel) => {
    const waiting: string[] = [];
    from.onmessage = ({ data }: MessageEvent<string>) => {
      read.push(data);
      if (to.readyState === "open") to.send(change(data));
      else waiting.push(change(data));
    };
    to.addEventListener("open", () => waiting.splice(0).forEach((text) => to.send(text)));
  };
  pipe(left.channel, right.channel);
  pipe(right.channel, left.channel);
  const sdpOf = (data: string) => (JSON.parse(data) as { sdp: string }).sdp;
  return {
    fromCreator: (kind: SignalKind, data: string) => {
      if (kind === "candidate") void left.add(data);
      else void left.describe("offer", sdpOf(data)).then(() => Promise.all([left.speak("answer"), right.speak("offer")]));
    },
    fromJoiner: (kind: SignalKind, data: string) => {
      if (kind === "candidate") void right.add(data);
      else void right.describe("answer", sdpOf(data));
    },
  };
};

async function runAll(): Promise<void> {
  const lines: string[] = [];
  let failures = 0;
  const report = (name: string, ok: boolean, detail: string) => {
    if (!ok) failures++;
    lines.push(`${ok ? "ok  " : "FAIL"} ${name}: ${detail}`);
  };
  const show = (r: Record<Role, Outcome>) => `creator ${r.creator}, joiner ${r.joiner}`;
  const keep = (text: string) => text;
  const secret = newSecret();

  const link = await connect({ creator: secret, joiner: secret }, honest);
  report("honest server, link", link.creator === "verified" && link.joiner === "verified", show(link));

  const typed = await connect({ creator: secret, joiner: null }, honest);
  report("honest server, typed code", typed.creator === "not verified" && typed.joiner === "not verified", show(typed));

  // This attack must succeed, or the next ones would prove nothing.
  const seen: string[] = [];
  const typedAttack = await connect({ creator: secret, joiner: null }, inTheMiddle(seen, keep));
  report(
    "attacker in the middle, typed code (expected to get in)",
    typedAttack.creator === "not verified" && typedAttack.joiner === "not verified" && seen.length >= 2,
    `${show(typedAttack)}, attacker read ${seen.length} messages`,
  );

  const attack = await connect({ creator: secret, joiner: secret }, inTheMiddle([], keep));
  report("attacker in the middle, link", Object.values(attack).includes("key_mismatch") && !Object.values(attack).some((o) => o.includes("verified")), show(attack));

  const noMac = (text: string) => text.replace(/"mac":"[^"]*"/, '"mac":""');
  const downgrade = await connect({ creator: secret, joiner: secret }, inTheMiddle([], noMac));
  report("attacker pretends the code was typed", downgrade.joiner === "key_mismatch" && downgrade.creator !== "verified", show(downgrade));

  // The server takes the joiner's place after the first connection broke; first without the rule, to prove the attack works.
  const secondOld = await connect({ creator: secret, joiner: null }, inTheMiddle([], keep));
  const second = await connect({ creator: secret, joiner: null }, inTheMiddle([], keep), true);
  report(
    "attacker skips the check after a reconnect",
    secondOld.creator === "not verified" && second.creator === "key_mismatch",
    `without the rule: ${show(secondOld)}; with it: ${show(second)}`,
  );

  const swapped = await connect({ creator: secret, joiner: secret }, swapsKey);
  report("server only swaps the key", swapped.creator === "unreachable" && swapped.joiner === "unreachable", show(swapped));

  lines.push(failures === 0 ? "ALL PASSED" : `${failures} FAILED`);
  const output = document.getElementById("results");
  if (output !== null) output.textContent = lines.join("\n");
}

void runAll();

import { encodeCandidate, parseCandidate, parseDescription, parsePeerMessage, type FileMessage } from "../protocol/peer";
import { encode, type Role, type SignalKind } from "../protocol/server";
import { checkProof, fingerprintOf, makeProof, type Fingerprints } from "./keyCheck";

/** How long one attempt may take before we call it unreachable. */
const ATTEMPT_MS = 20_000;
/** How long a connected link may be interrupted; short gaps heal by themselves. */
const INTERRUPTED_MS = 8_000;
/** A paused sender continues when this little is left to send. */
const RESUME_BELOW = 256_000;

export type PeerFailure = "unreachable" | "key_mismatch" | "bad_message";

/** What a link reports back; throwing from message or chunk closes the link. */
export interface PeerEvents {
  signal(kind: SignalKind, data: string): void;
  connected(verified: boolean): void;
  message(message: FileMessage): void;
  chunk(data: ArrayBuffer): void;
  /** The send buffer has room again. */
  drained(): void;
  failed(reason: PeerFailure): void;
}

export interface PeerOptions {
  role: Role;
  attempt: number;
  /** null when the code was typed, so there is nothing to check keys with. */
  secret: string | null;
  /** True once a connection of this session passed the key check; a missing proof is then an attack. */
  mustVerify: boolean;
  events: PeerEvents;
}

/** The parts of PeerLink the session uses, so tests can pass a fake. */
export interface Peer {
  readonly attempt: number;
  start(): void;
  receive(kind: SignalKind, data: string): void;
  send(message: FileMessage): void;
  sendChunk(chunk: Uint8Array<ArrayBuffer>): void;
  /** Bytes still waiting in this browser. */
  buffered(): number;
  close(): void;
}

/** Opens a connection that uses Cloudflare's free STUN server to learn its public address. */
export function newConnection(): RTCPeerConnection {
  return new RTCPeerConnection({ iceServers: [{ urls: "stun:stun.cloudflare.com:3478" }] });
}

/** One attempt at a direct connection, including the key check. */
export class PeerLink implements Peer {
  readonly attempt: number;
  private readonly connection: RTCPeerConnection;
  private readonly channel: RTCDataChannel;
  private readonly early: RTCIceCandidateInit[] = [];
  private work: Promise<void> = Promise.resolve();
  private timer: ReturnType<typeof setTimeout> | undefined;
  private state: "opening" | "checking" | "ready" | "closed" = "opening";

  constructor(
    private readonly options: PeerOptions,
    createConnection: () => RTCPeerConnection = newConnection,
  ) {
    this.attempt = options.attempt;
    this.connection = createConnection();
    // Both sides agree on the channel in advance, so neither accepts one it does not expect.
    this.channel = this.connection.createDataChannel("droplink", { negotiated: true, id: 0 });
    this.channel.binaryType = "arraybuffer";
    this.channel.bufferedAmountLowThreshold = RESUME_BELOW;
    this.channel.onbufferedamountlow = () => options.events.drained();

    this.connection.onicecandidate = ({ candidate }) => {
      if (candidate !== null && candidate.candidate !== "" && this.state !== "closed") {
        options.events.signal("candidate", encodeCandidate(this.attempt, candidate));
      }
    };
    this.connection.onconnectionstatechange = () => this.onConnectionState();
    this.channel.onopen = () => this.run(() => this.sendProof());
    this.channel.onmessage = ({ data }: MessageEvent<unknown>) => this.run(() => this.onMessage(data));
    this.channel.onclose = () => this.fail("unreachable");
    this.failAfter(ATTEMPT_MS);
  }

  /** Sends the first offer; only the creator calls this, so both sides never offer at once. */
  start(): void {
    this.run(async () => {
      await this.connection.setLocalDescription(await this.connection.createOffer());
      this.sendDescription("offer");
    });
  }

  /** Handles connection details from the other browser. */
  receive(kind: SignalKind, data: string): void {
    this.run(async () => {
      if (kind === "candidate") {
        const { candidate } = parseCandidate(data);
        // Candidates can arrive before the description they belong to.
        if (this.connection.remoteDescription === null) this.early.push(candidate);
        else await this.addCandidate(candidate);
        return;
      }
      const { sdp } = parseDescription(data);
      fingerprintOf(sdp);
      await this.connection.setRemoteDescription({ type: kind, sdp });
      for (const candidate of this.early.splice(0)) await this.addCandidate(candidate);
      if (kind === "offer") {
        await this.connection.setLocalDescription(await this.connection.createAnswer());
        this.sendDescription("answer");
      }
    });
  }

  send(message: FileMessage): void {
    if (this.usable()) this.channel.send(encode(message));
  }

  sendChunk(chunk: Uint8Array<ArrayBuffer>): void {
    if (this.usable()) this.channel.send(chunk);
  }

  buffered(): number {
    return this.channel.bufferedAmount;
  }

  close(): void {
    if (this.state === "closed") return;
    this.state = "closed";
    clearTimeout(this.timer);
    this.channel.close();
    this.connection.close();
  }

  private usable(): boolean {
    return this.state === "ready" && this.channel.readyState === "open";
  }

  /** Runs steps one after another, so a message never overtakes the check before it. */
  private run(step: () => Promise<void>): void {
    this.work = this.work.then(async () => {
      if (this.state === "closed") return;
      try {
        await step();
      } catch {
        this.fail("bad_message");
      }
    });
  }

  private sendDescription(kind: "offer" | "answer"): void {
    const sdp = this.connection.localDescription?.sdp;
    if (sdp === undefined || this.state === "closed") return;
    this.options.events.signal(kind, JSON.stringify({ attempt: this.attempt, sdp }));
  }

  private async addCandidate(candidate: RTCIceCandidateInit): Promise<void> {
    try {
      await this.connection.addIceCandidate(candidate);
    } catch {
      // One unusable address is normal; the others may still work.
    }
  }

  private async sendProof(): Promise<void> {
    this.state = "checking";
    const { role, secret } = this.options;
    const mac = secret === null ? "" : await makeProof(secret, role, this.fingerprints());
    if (this.channel.readyState === "open") this.channel.send(encode({ type: "verify", mac }));
  }

  private async onMessage(data: unknown): Promise<void> {
    if (data instanceof ArrayBuffer) {
      if (this.state !== "ready") return this.fail("bad_message");
      return this.options.events.chunk(data);
    }
    const message = parsePeerMessage(data);
    if (this.state === "ready" && message.type !== "verify") {
      this.options.events.message(message);
    } else if (this.state === "checking" && message.type === "verify") {
      await this.checkMac(message.mac);
    } else {
      this.fail("bad_message");
    }
  }

  private async checkMac(mac: string): Promise<void> {
    const { role, secret, mustVerify, events } = this.options;
    const other = role === "creator" ? "joiner" : "creator";
    // Only a joiner that typed the code may have no proof, and only the creator may accept that.
    const unverified = secret === null || (role === "creator" && mac === "" && !mustVerify);
    if (!unverified && (mac === "" || !(await checkProof(secret, other, this.fingerprints(), mac)))) {
      this.fail("key_mismatch");
      return;
    }
    if (this.state !== "checking") return;
    this.state = "ready";
    clearTimeout(this.timer);
    events.connected(!unverified);
  }

  /** The keys this browser really uses, taken from the descriptions it applied. */
  private fingerprints(): Fingerprints {
    const local = fingerprintOf(this.connection.localDescription?.sdp ?? "");
    const remote = fingerprintOf(this.connection.remoteDescription?.sdp ?? "");
    return this.options.role === "creator" ? { creator: local, joiner: remote } : { creator: remote, joiner: local };
  }

  private onConnectionState(): void {
    const now = this.connection.connectionState;
    if (now === "failed" || now === "closed") this.fail("unreachable");
    else if (now === "disconnected" && this.state === "ready") this.failAfter(INTERRUPTED_MS);
    else if (now === "connected" && this.state === "ready") clearTimeout(this.timer);
  }

  private failAfter(ms: number): void {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.fail("unreachable"), ms);
  }

  private fail(reason: PeerFailure): void {
    if (this.state === "closed") return;
    this.close();
    this.options.events.failed(reason);
  }
}

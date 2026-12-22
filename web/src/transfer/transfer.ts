import { toBase64Url } from "../protocol/base64url";
import { MAX_FILE_BYTES, type FileMessage } from "../protocol/peer";
import type { Role } from "../protocol/server";
import { BadMessage } from "../protocol/shape";
import { cleanName, extensionOf } from "./fileName";
import { fileType, type FileType } from "./fileType";

export const CHUNK_BYTES = 16_000;
const NUMBER_BYTES = 4;
/** The sender reads this much of the file at a time. */
const READ_BYTES = CHUNK_BYTES * 64;
/** The sender pauses when this much is waiting in its browser. */
export const PAUSE_ABOVE = 1_000_000;
/** An offer must be on screen this long before Accept works. */
const ACCEPT_DELAY_MS = 1_000;
const MAX_OFFERS = 10;
const OFFER_WINDOW_MS = 60_000;
/** iPhones fail a download whose address is removed too early. */
const REVOKE_DELAY_MS = 60_000;

/** The direct connection, as far as files need it. */
export interface Wire {
  send(message: FileMessage): void;
  sendChunk(chunk: Uint8Array<ArrayBuffer>): void;
  /** Bytes still waiting in this browser. */
  buffered(): number;
}

export type Result =
  | "sent"
  | "arrived_anyway"
  | "refused"
  | "withdrawn"
  | "you_stopped"
  | "they_stopped"
  | "interrupted"
  | "damaged"
  | "read_failed"
  | "empty"
  | "too_big"
  | "too_many"
  | "no_memory";

/** How the last transfer ended; file is set when it makes sense to send it again. */
export interface Outcome {
  result: Result;
  name: string;
  file: File | null;
}

/** A finished file, waiting to be saved. */
export interface ReceivedFile {
  name: string;
  size: number;
  url: string;
}

/** What is happening now, one shape per situation. */
export type Slot =
  | { kind: "free" }
  | { kind: "preparing" | "offered"; name: string; size: number }
  | { kind: "sending" | "receiving"; name: string; size: number; percent: number }
  | { kind: "incoming"; name: string; size: number; extension: string; type: FileType; ready: boolean }
  | { kind: "checking" | "stopping"; name: string; size: number };

export interface TransferState {
  slot: Slot;
  last: Outcome | null;
  /** A chosen file that waits for its turn or for the connection. */
  next: { name: string; size: number } | null;
  received: ReceivedFile | null;
}

interface Incoming {
  id: number;
  name: string;
  size: number;
  sha256: string;
}

type Job =
  | { step: "free" }
  | { step: "preparing"; file: File }
  | { step: "offered"; id: number; file: File }
  | { step: "sending"; id: number; file: File; sent: number }
  | { step: "incoming"; id: number; file: Incoming; ready: boolean }
  | { step: "receiving"; id: number; file: Incoming; bytes: Uint8Array<ArrayBuffer>; got: number }
  | { step: "checking"; id: number; file: Incoming }
  | { step: "stopping"; id: number; file: Incoming; got: number; result: Result };

type SendingJob = Extract<Job, { step: "sending" }>;
type ReceivingJob = Extract<Job, { step: "receiving" }>;

/** Sends and receives one file at a time. Throws BadMessage when the other device breaks the protocol. */
export class Transfer {
  private job: Job = { step: "free" };
  private wire: Wire | null = null;
  private role: Role = "creator";
  private lastOwnId = 0;
  private lastPeerId = 0;
  private ownOffers: number[] = [];
  private peerOffers: number[] = [];

  private last: (Outcome & { id: number }) | null = null;
  private next: File | null = null;
  private received: ReceivedFile | null = null;
  private acceptTimer: ReturnType<typeof setTimeout> | undefined;
  private resume: (() => void) | null = null;

  constructor(private readonly onChange: () => void) {}

  state(): TransferState {
    const { last, next } = this;
    return {
      slot: slotOf(this.job),
      // The sender may be passing on a disguised file, so it sees the cleaned name too.
      last: last === null ? null : { result: last.result, name: cleanName(last.name), file: last.file },
      next: next === null ? null : { name: cleanName(next.name), size: next.size },
      received: this.received,
    };
  }

  /** True while file data is moving or being checked. */
  running(): boolean {
    return this.job.step === "sending" || this.job.step === "receiving" || this.job.step === "checking";
  }

  /** Starts using a direct connection whose keys were checked. */
  connect(role: Role, wire: Wire): void {
    this.role = role;
    this.wire = wire;
    this.lastOwnId = 0;
    this.lastPeerId = 0;
    this.ownOffers = [];
    this.peerOffers = [];
    this.offerNext();
    this.onChange();
  }

  /** The direct connection is gone; a file nobody accepted yet is offered again later. */
  disconnect(): void {
    if (this.wire === null) return;
    this.wire = null;
    const { job } = this;
    if (job.step === "preparing" || job.step === "offered") {
      this.next ??= job.file;
      this.free(null);
    } else if (job.step === "sending") {
      this.free("interrupted", job.file);
    } else if (job.step === "receiving" || job.step === "checking") {
      this.free("interrupted");
    } else if (job.step === "stopping") {
      this.free(job.result);
    } else {
      this.free(null);
    }
  }

  /** Forgets everything except a finished file, which may still be saved. */
  stop(): void {
    this.next = null;
    this.disconnect();
    this.last = null;
    this.next = null;
  }

  /** Forgets everything. */
  reset(): void {
    this.stop();
    this.dropReceived();
  }

  /** Offers a file, or keeps it until that is possible. */
  send(file: File): void {
    this.last = null;
    if (file.size === 0) this.last = { id: 0, result: "empty", name: file.name, file: null };
    else if (file.size > MAX_FILE_BYTES) this.last = { id: 0, result: "too_big", name: file.name, file: null };
    else {
      this.next = file;
      this.offerNext();
    }
    this.onChange();
  }

  /** Takes back a file that is still waiting for its turn. */
  forgetNext(): void {
    this.next = null;
    this.onChange();
  }

  /** Allows the offered file to be sent; only call this after a person pressed Accept. */
  accept(): void {
    const { job } = this;
    if (job.step !== "incoming" || !job.ready) return;
    this.last = null;
    this.dropReceived();
    let bytes: Uint8Array<ArrayBuffer>;
    try {
      bytes = new Uint8Array(job.file.size);
    } catch {
      this.wire?.send({ type: "reject", id: job.id });
      return this.free("no_memory");
    }
    this.job = { step: "receiving", id: job.id, file: job.file, bytes, got: 0 };
    this.wire?.send({ type: "accept", id: job.id });
    this.onChange();
  }

  /** Refuses an offer, or stops whatever is going on. */
  cancel(): void {
    const { job } = this;
    switch (job.step) {
      case "preparing":
        return this.free("you_stopped", job.file);
      case "offered":
      case "sending":
        this.wire?.send({ type: "cancel", id: job.id, reason: "stopped" });
        return this.free("you_stopped", job.file);
      case "incoming":
        this.wire?.send({ type: "reject", id: job.id });
        return this.free(null);
      case "receiving":
        return this.stopReceiving(job, job.got, "stopped", "you_stopped");
      case "checking":
        return this.stopReceiving(job, job.file.size, "stopped", "you_stopped");
    }
  }

  /** Handles a message from the other device. */
  onMessage(message: FileMessage): void {
    if (message.type === "offer") return this.onOffer(message);
    const { type, id } = message;
    const own = this.isOwn(id);
    if (id > (own ? this.lastOwnId : this.lastPeerId)) throw new BadMessage("unknown transfer");
    if (type !== "cancel" && !own) throw new BadMessage("answer to its own file");

    const { job } = this;
    if (!("id" in job) || job.id !== id) {
      // Our cancel and their answer can cross, so news about an ended transfer is normal.
      if (type === "complete" && this.last?.id === id) {
        this.last = { ...this.last, result: "arrived_anyway", file: null };
        this.onChange();
      }
      return;
    }
    if (type === "accept" && job.step === "offered") {
      const sending: SendingJob = { step: "sending", id, file: job.file, sent: 0 };
      this.job = sending;
      this.onChange();
      void this.sendChunks(sending);
    } else if (type === "reject" && job.step === "offered") {
      this.free("refused", job.file);
    } else if (type === "complete" && job.step === "sending" && job.sent === job.file.size) {
      this.free("sent");
    } else if (type === "cancel" && job.step !== "offered") {
      this.onCancel(job, message.reason);
    } else {
      throw new BadMessage("wrong step");
    }
  }

  /** Handles one piece of a file: a 4-byte number, then the data. */
  onChunk(data: ArrayBuffer): void {
    const { job } = this;
    if (job.step !== "receiving" && job.step !== "stopping") throw new BadMessage("file data nobody accepted");
    const expected = Math.min(CHUNK_BYTES, job.file.size - job.got);
    if (expected === 0 || data.byteLength !== NUMBER_BYTES + expected) throw new BadMessage("wrong chunk length");
    if (new DataView(data).getUint32(0) !== job.got / CHUNK_BYTES) throw new BadMessage("wrong chunk number");
    const before = job.got;
    job.got += expected;
    if (job.step === "stopping") return;
    job.bytes.set(new Uint8Array(data, NUMBER_BYTES), before);
    if (job.got === job.file.size) void this.finish(job);
    else this.showProgress(before, job.got, job.file.size);
  }

  /** The browser's send buffer has room again. */
  onDrained(): void {
    this.resume?.();
  }

  private onOffer(offer: Extract<FileMessage, { type: "offer" }>): void {
    if (this.isOwn(offer.id) || offer.id <= this.lastPeerId) throw new BadMessage("wrong transfer number");
    this.lastPeerId = offer.id;
    if (!countOffer(this.peerOffers, OFFER_WINDOW_MS)) throw new BadMessage("too many offers");

    const { job } = this;
    if (job.step === "offered") {
      // Both offered at once: the creator's offer wins, and the joiner's waits its turn.
      if (this.role === "creator") return;
      this.wire?.send({ type: "cancel", id: job.id, reason: "replaced" });
      this.next ??= job.file;
    } else if (job.step === "preparing") {
      this.next ??= job.file;
    } else if (job.step !== "free") {
      throw new BadMessage("offer during a transfer");
    }
    const { id, name, size, sha256 } = offer;
    const incoming: Job = { step: "incoming", id, file: { id, name: cleanName(name), size, sha256 }, ready: false };
    this.job = incoming;
    // Without this wait, swapping one offer for another could catch a tap meant for the first.
    this.acceptTimer = setTimeout(() => {
      incoming.ready = true;
      this.onChange();
    }, ACCEPT_DELAY_MS);
    this.onChange();
  }

  private onCancel(job: Extract<Job, { id: number }>, reason: string): void {
    if (job.step === "sending") {
      // The receiver drops our chunks until it sees this confirmation.
      this.wire?.send({ type: "cancel", id: job.id, reason: "stopped" });
      this.free(reason === "damaged" ? "damaged" : "they_stopped", job.file);
    } else if (job.step === "stopping") {
      this.free(job.result);
    } else if (job.step === "incoming") {
      this.free(reason === "replaced" ? null : "withdrawn");
    } else {
      this.free(reason === "read_failed" ? "read_failed" : "they_stopped");
    }
  }

  private offerNext(): void {
    if (this.next === null || this.wire === null || this.job.step !== "free") return;
    const file = this.next;
    this.next = null;
    void this.offer(file);
  }

  private async offer(file: File): Promise<void> {
    const job: Job = { step: "preparing", file };
    this.job = job;
    let sha256: string;
    try {
      sha256 = await hash(await file.arrayBuffer());
    } catch {
      if (this.job === job) this.free("read_failed");
      return;
    }
    if (this.job !== job) return;
    // A little stricter than the receiver, whose clock starts a moment later.
    if (!countOffer(this.ownOffers, OFFER_WINDOW_MS + 5_000)) return this.free("too_many", file);
    this.lastOwnId += this.lastOwnId === 0 ? (this.role === "creator" ? 1 : 2) : 2;
    this.job = { step: "offered", id: this.lastOwnId, file };
    this.wire?.send({ type: "offer", id: this.lastOwnId, name: cleanName(file.name), size: file.size, sha256 });
    this.onChange();
  }

  private async sendChunks(job: SendingJob): Promise<void> {
    const { file } = job;
    while (job.sent < file.size) {
      const wanted = Math.min(READ_BYTES, file.size - job.sent);
      let block: Uint8Array;
      try {
        block = new Uint8Array(await file.slice(job.sent, job.sent + wanted).arrayBuffer());
        if (block.length !== wanted) throw new Error("the file changed");
      } catch {
        if (this.job !== job) return;
        this.wire?.send({ type: "cancel", id: job.id, reason: "read_failed" });
        return this.free("read_failed");
      }
      for (let start = 0; start < block.length; start += CHUNK_BYTES) {
        if ((this.wire?.buffered() ?? 0) >= PAUSE_ABOVE) await this.waitForRoom();
        if (this.job !== job) return;
        const data = block.subarray(start, start + CHUNK_BYTES);
        const chunk = new Uint8Array(NUMBER_BYTES + data.length);
        new DataView(chunk.buffer).setUint32(0, job.sent / CHUNK_BYTES);
        chunk.set(data, NUMBER_BYTES);
        this.wire?.sendChunk(chunk);
        const before = job.sent;
        job.sent += data.length;
        this.showProgress(before, job.sent, file.size);
      }
    }
  }

  private waitForRoom(): Promise<void> {
    return new Promise((resolve) => {
      this.resume = () => {
        this.resume = null;
        resolve();
      };
    });
  }

  private async finish(job: ReceivingJob): Promise<void> {
    const checking: Job = { step: "checking", id: job.id, file: job.file };
    this.job = checking;
    this.onChange();
    const intact = (await hash(job.bytes)) === job.file.sha256;
    if (this.job !== checking) return;
    if (!intact) return this.stopReceiving(job, job.file.size, "damaged", "damaged");
    // A plain binary type keeps the browser from opening the file inside our site.
    const blob = new Blob([job.bytes], { type: "application/octet-stream" });
    this.received = { name: job.file.name, size: job.file.size, url: URL.createObjectURL(blob) };
    this.wire?.send({ type: "complete", id: job.id });
    this.free(null);
  }

  /** Drops the data and waits for the sender to confirm, because chunks may still be on their way. */
  private stopReceiving(
    job: { id: number; file: Incoming },
    got: number,
    reason: "stopped" | "damaged",
    result: Result,
  ): void {
    this.wire?.send({ type: "cancel", id: job.id, reason });
    this.job = { step: "stopping", id: job.id, file: job.file, got, result };
    this.onChange();
  }

  /** Ends the current transfer, says how, and starts the next one if a file is waiting. */
  private free(result: Result | null, file: File | null = null): void {
    const { job } = this;
    clearTimeout(this.acceptTimer);
    if (result !== null && job.step !== "free") {
      this.last = { id: "id" in job ? job.id : 0, result, name: job.file.name, file };
    }
    this.job = { step: "free" };
    this.resume?.();
    this.offerNext();
    this.onChange();
  }

  private dropReceived(): void {
    if (this.received === null) return;
    const { url } = this.received;
    this.received = null;
    setTimeout(() => URL.revokeObjectURL(url), REVOKE_DELAY_MS);
  }

  private isOwn(id: number): boolean {
    return (id % 2 === 1) === (this.role === "creator");
  }

  /** Tells the screen only when the whole percentage changes. */
  private showProgress(before: number, now: number, size: number): void {
    if (percentOf(before, size) !== percentOf(now, size)) this.onChange();
  }
}

function slotOf(job: Job): Slot {
  if (job.step === "free") return { kind: "free" };
  const { size } = job.file;
  const name = cleanName(job.file.name);
  switch (job.step) {
    case "sending":
      return { kind: "sending", name, size, percent: percentOf(job.sent, size) };
    case "receiving":
      return { kind: "receiving", name, size, percent: percentOf(job.got, size) };
    case "incoming": {
      const extension = extensionOf(name);
      return { kind: "incoming", name, size, extension, type: fileType(extension), ready: job.ready };
    }
    default:
      return { kind: job.step, name, size };
  }
}

function percentOf(part: number, whole: number): number {
  return Math.floor((part / whole) * 100);
}

/** Notes an offer, and reports whether it is within the limit. */
function countOffer(times: number[], windowMs: number): boolean {
  const now = Date.now();
  while (times[0] !== undefined && times[0] <= now - windowMs) times.shift();
  if (times.length >= MAX_OFFERS) return false;
  times.push(now);
  return true;
}

async function hash(data: BufferSource): Promise<string> {
  return toBase64Url(new Uint8Array(await crypto.subtle.digest("SHA-256", data)));
}

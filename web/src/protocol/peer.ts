import { oneOf, orNull, parseFields, parseMessage, textLike, textUpTo, wholeNumber, type MessageOf } from "./shape";

const attempt = wholeNumber(1, 1_000_000);
const id = wholeNumber(1, 1_000_000);

/** The largest file either device accepts. */
export const MAX_FILE_BYTES = 50_000_000;

/** Messages on the direct connection; file data travels as binary chunks instead. */
const peerShapes = {
  verify: { mac: textLike(/^([A-Za-z0-9_-]{43})?$/) },
  offer: { id, name: textUpTo(255), size: wholeNumber(1, MAX_FILE_BYTES), sha256: textLike(/^[A-Za-z0-9_-]{43}$/) },
  accept: { id },
  reject: { id },
  complete: { id },
  cancel: { id, reason: oneOf("stopped", "read_failed", "damaged", "replaced") },
};

export type PeerMessage = MessageOf<typeof peerShapes>;
/** Everything after the key check. */
export type FileMessage = Exclude<PeerMessage, { type: "verify" }>;

/** Reads a message from the other browser, or throws BadMessage. */
export function parsePeerMessage(text: unknown): PeerMessage {
  return parseMessage(text, peerShapes, 2048);
}

const descriptionShape = { attempt, sdp: textUpTo(15_000) };
const candidateShape = {
  attempt,
  candidate: textUpTo(2_000),
  mid: orNull(textUpTo(32)),
  line: orNull(wholeNumber(0, 32)),
  ufrag: orNull(textUpTo(256)),
};

/** Reads the data of an offer or answer. */
export function parseDescription(data: string): { attempt: number; sdp: string } {
  return parseFields(data, descriptionShape, 15_000);
}

/** Reads the data of a candidate, in the browser's own form. */
export function parseCandidate(data: string): { attempt: number; candidate: RTCIceCandidateInit } {
  const { attempt, candidate, mid, line, ufrag } = parseFields(data, candidateShape, 15_000);
  return { attempt, candidate: { candidate, sdpMid: mid, sdpMLineIndex: line, usernameFragment: ufrag } };
}

/** Writes a candidate as signal data. */
export function encodeCandidate(attempt: number, c: RTCIceCandidate): string {
  return JSON.stringify({
    attempt,
    candidate: c.candidate,
    mid: c.sdpMid,
    line: c.sdpMLineIndex,
    ufrag: c.usernameFragment,
  });
}

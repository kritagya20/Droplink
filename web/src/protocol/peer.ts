import { orNull, parseFields, parseMessage, textLike, textUpTo, wholeNumber, type MessageOf } from "./shape";

const attempt = wholeNumber(1, 1_000_000);
const testNumber = wholeNumber(1, 1_000_000);

/** Messages on the direct connection; test and test_ok go away in Phase 4. */
const peerShapes = {
  verify: { mac: textLike(/^([A-Za-z0-9_-]{43})?$/) },
  test: { n: testNumber },
  test_ok: { n: testNumber },
};

export type PeerMessage = MessageOf<typeof peerShapes>;

/** Reads a message from the other browser, or throws BadMessage. */
export function parsePeerMessage(text: unknown): PeerMessage {
  return parseMessage(text, peerShapes, 1024);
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

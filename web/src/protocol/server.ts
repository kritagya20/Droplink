import { isBoolean, oneOf, parseMessage, textLike, textUpTo, wholeNumber, type MessageOf } from "./shape";

const code = textLike(/^[0-9A-HJKMNP-TV-Z]{8}$/);
const secret = textLike(/^[A-Z2-7]{26}$/);
const secretOrEmpty = textLike(/^([A-Z2-7]{26})?$/);
const check = textLike(/^[0-9]{3}$/);
const seconds = wholeNumber(0, 86_400);
const role = oneOf("creator", "joiner");
const signalKind = oneOf("offer", "answer", "candidate");

/** The longest signal data the server passes on, in bytes. */
export const MAX_SIGNAL_BYTES = 15_000;

/** Every message the server may send, with its exact fields. */
const serverShapes = {
  created: { code, token: secret, code_expires_in: seconds, room_expires_in: seconds },
  join_waiting: { check, expires_in: seconds, peer_online: isBoolean },
  join_request: { request_id: secret, check, expires_in: seconds },
  request_ended: { request_id: secret },
  joined: { role, token: secretOrEmpty, room_expires_in: seconds },
  rejoined: {
    role,
    token: secret,
    paired: isBoolean,
    peer_online: isBoolean,
    code_expires_in: seconds,
    room_expires_in: seconds,
  },
  peer_status: { online: isBoolean },
  denied: {},
  peer_left: {},
  signal: { kind: signalKind, data: textUpTo(MAX_SIGNAL_BYTES) },
  pong: {},
  error: { code: textLike(/^[a-z_]{1,40}$/), conn_id: textUpTo(64) },
};

export type ServerMessage = MessageOf<typeof serverShapes>;
export type Role = "creator" | "joiner";
export type SignalKind = "offer" | "answer" | "candidate";

/** Everything this page may send to the server. */
export type ClientMessage =
  | { type: "create" | "leave" | "ping" }
  | { type: "join"; code: string }
  | { type: "rejoin"; code: string; token: string }
  | { type: "approve" | "deny"; request_id: string }
  | { type: "signal"; kind: SignalKind; data: string };

/** Reads a server message, or throws BadMessage. */
export function parseServerMessage(text: unknown): ServerMessage {
  return parseMessage(text, serverShapes, 32_768);
}

/** Turns a message into the text to send, with the protocol version. */
export function encode<T extends { type: string }>(message: T): string {
  return JSON.stringify({ v: 1, ...message });
}

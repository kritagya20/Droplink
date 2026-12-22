import { describe, expect, it } from "vitest";
import { parseCandidate, parseDescription, parsePeerMessage } from "./peer";
import { encode, parseServerMessage } from "./server";
import { BadMessage } from "./shape";

const secret = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";

const offerWith = (change: object) =>
  JSON.stringify({ v: 1, type: "offer", id: 1, name: "a.txt", size: 50_000_000, sha256: "A".repeat(43), ...change });

describe("parseServerMessage", () => {
  it.each([
    { type: "created", code: "7KQ2M9XA", token: secret, code_expires_in: 600, room_expires_in: 1800 },
    { type: "join_waiting", check: "042", expires_in: 60, peer_online: false },
    { type: "joined", role: "creator", token: "", room_expires_in: 1700 },
    { type: "signal", kind: "offer", data: "x".repeat(15_000) },
    { type: "peer_left" },
    { type: "error", code: "room_not_found", conn_id: secret },
  ])("accepts $type", (message) => {
    expect(parseServerMessage(encode(message))).toEqual(message);
  });

  it.each([
    ["not text", new ArrayBuffer(2)],
    ["not JSON", "hello"],
    ["an array", "[]"],
    ["null", "null"],
    ["another version", '{"v":2,"type":"pong"}'],
    ["no version", '{"type":"pong"}'],
    ["an unknown type", '{"v":1,"type":"hack"}'],
    ["an inherited name as type", '{"v":1,"type":"constructor"}'],
    ["a __proto__ field", '{"v":1,"type":"pong","__proto__":{}}'],
    ["an extra field", '{"v":1,"type":"pong","x":1}'],
    ["a missing field", '{"v":1,"type":"peer_status"}'],
    ["a wrong field type", '{"v":1,"type":"peer_status","online":"yes"}'],
    ["markup as the check number", '{"v":1,"type":"join_waiting","check":"<b>","expires_in":60,"peer_online":true}'],
    ["a negative time", '{"v":1,"type":"join_waiting","check":"042","expires_in":-1,"peer_online":true}'],
    ["too much signal data", encode({ type: "signal", kind: "offer", data: "x".repeat(15_001) })],
    ["an unknown signal kind", encode({ type: "signal", kind: "video", data: "x" })],
  ])("refuses %s", (_name, text) => {
    expect(() => parseServerMessage(text)).toThrow(BadMessage);
  });
});

describe("messages between browsers", () => {
  it("accepts a proof, or none", () => {
    expect(parsePeerMessage(encode({ type: "verify", mac: "A".repeat(43) }))).toEqual({ type: "verify", mac: "A".repeat(43) });
    expect(parsePeerMessage('{"v":1,"type":"verify","mac":""}')).toEqual({ type: "verify", mac: "" });
  });

  it.each([
    ["a short proof", '{"v":1,"type":"verify","mac":"abc"}'],
    ["a server message", '{"v":1,"type":"pong"}'],
    ["transfer number zero", '{"v":1,"type":"accept","id":0}'],
    ["an empty file", offerWith({ size: 0 })],
    ["a file over 50 MB", offerWith({ size: 50_000_001 })],
    ["part of a byte", offerWith({ size: 1.5 })],
    ["an empty name", offerWith({ name: "" })],
    ["a name over 255 characters", offerWith({ name: "a".repeat(256) })],
    ["a short hash", offerWith({ sha256: "A".repeat(42) })],
    ["a claimed type", offerWith({ mime: "image/png" })],
    ["an unknown reason", '{"v":1,"type":"cancel","id":1,"reason":"bored"}'],
    ["a removed test message", '{"v":1,"type":"test","n":1}'],
    ["over 2,048 characters", '{"v":1,"type":"accept","id":1}' + " ".repeat(2048)],
  ])("refuses %s", (_name, text) => {
    expect(() => parsePeerMessage(text)).toThrow(BadMessage);
  });

  it("reads connection details strictly", () => {
    expect(parseDescription('{"attempt":2,"sdp":"v=0"}')).toEqual({ attempt: 2, sdp: "v=0" });
    expect(parseCandidate('{"attempt":1,"candidate":"c","mid":"0","line":0,"ufrag":null}').candidate).toEqual({
      candidate: "c",
      sdpMid: "0",
      sdpMLineIndex: 0,
      usernameFragment: null,
    });
    expect(() => parseDescription('{"attempt":0,"sdp":"v=0"}')).toThrow(BadMessage);
    expect(() => parseDescription('{"attempt":1,"sdp":"v=0","type":"offer"}')).toThrow(BadMessage);
    expect(() => parseCandidate('{"attempt":1,"candidate":"c"}')).toThrow(BadMessage);
  });
});

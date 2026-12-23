import { describe, expect, it, vi } from "vitest";
import { encode } from "../protocol/server";
import { newSecret } from "./keyCheck";
import { PeerLink } from "./peerLink";

const description = (key: string) => ({
  sdp: `v=0\r\nm=application 9 UDP/DTLS/SCTP webrtc-datachannel\r\na=fingerprint:sha-256 ${Array(32).fill(key).join(":")}\r\n`,
});

/** Opens a creator's link with a faked browser connection, answers without a proof, and says how it ended. */
async function answerWithoutProof(mustVerify: boolean): Promise<string> {
  const channel = {
    readyState: "open",
    bufferedAmount: 0,
    send: () => undefined,
    close: () => undefined,
    onopen: () => undefined,
    onmessage: (_event: { data: unknown }) => undefined,
  };
  const connection = {
    connectionState: "connected",
    localDescription: description("AA"),
    remoteDescription: description("BB"),
    createDataChannel: () => channel,
    close: () => undefined,
  };
  const ended = vi.fn<(outcome: string) => void>();
  const link = new PeerLink(
    {
      role: "creator",
      attempt: 1,
      secret: newSecret(),
      mustVerify,
      events: {
        signal: () => undefined,
        connected: (verified) => ended(verified ? "verified" : "not verified"),
        message: () => undefined,
        chunk: () => undefined,
        drained: () => undefined,
        failed: ended,
      },
    },
    () => connection as unknown as RTCPeerConnection,
  );
  channel.onopen();
  channel.onmessage({ data: encode({ type: "verify", mac: "" }) });
  await vi.waitFor(() => expect(ended).toHaveBeenCalled());
  link.close();
  return ended.mock.calls.map(([outcome]) => outcome).join();
}

describe("a creator whose joiner sends no proof", () => {
  it("accepts it as not verified, because the code may have been typed", async () => {
    expect(await answerWithoutProof(false)).toBe("not verified");
  });

  it("refuses it when an earlier connection was verified", async () => {
    expect(await answerWithoutProof(true)).toBe("key_mismatch");
  });
});

import type { SessionState } from "../connection/session";
import { isTrouble } from "./trouble";

/** What the string telephone shows; it always follows the real state. */
export interface Scene {
  mood: "calm" | "connected" | "trouble";
  /** The other can: only drawn faintly until somebody holds it. */
  other: "expected" | "there";
  string: "loose" | "slack" | "tight" | "cut";
  /** Whether nobody can be in between, or null when there is no line yet. */
  checked: boolean | null;
  /** Where the file is on the string, from 0 (you) to 1 (them). */
  parcel: number | null;
}

const normalEnds = new Set(["peer_left", "room_expired", "request_expired"]);

/** Turns the session's state into a picture. */
export function sceneOf(state: SessionState): Scene {
  switch (state.kind) {
    case "idle":
    case "connecting":
      return { mood: "calm", other: "expected", string: "loose", checked: null, parcel: null };
    case "hosting":
    case "asking":
      return { mood: "calm", other: "expected", string: "slack", checked: null, parcel: null };
    case "ended":
      // A goodbye or an old invitation is normal; only real problems get the warning colour.
      return { mood: normalEnds.has(state.reason) ? "calm" : "trouble", other: "expected", string: "cut", checked: null, parcel: null };
    case "paired":
      if (state.direct === "stuck") return { mood: "trouble", other: "there", string: "cut", checked: null, parcel: null };
      if (state.direct === "connecting") return { mood: "calm", other: "there", string: "slack", checked: null, parcel: null };
      return { mood: "connected", other: "there", string: "tight", checked: state.verified, parcel: parcelOf(state.transfer.slot) };
  }
}

type Slot = Extract<SessionState, { kind: "paired" }>["transfer"]["slot"];

function parcelOf(slot: Slot): number | null {
  switch (slot.kind) {
    case "offered":
      return 0;
    case "sending":
      return slot.percent / 100;
    case "incoming":
      return 1;
    case "receiving":
      return 1 - slot.percent / 100;
    case "checking":
      return 0;
    default:
      return null;
  }
}

/** The tab's title, so a person in another tab knows when they are needed. */
export function tabTitle(state: SessionState): string {
  const news = newsOf(state);
  return news === "" ? "Droplink" : `${news} · Droplink`;
}

function newsOf(state: SessionState): string {
  if (state.kind === "hosting") return state.request === null ? "Waiting for them" : "Is this them?";
  if (state.kind === "asking") return "Waiting to be let in";
  if (state.kind === "ended") return isTrouble(state.reason) ? "Not available" : "Disconnected";
  if (state.kind !== "paired") return "";
  const { slot, received } = state.transfer;
  if (slot.kind === "incoming") return "A file for you";
  if (slot.kind === "sending" || slot.kind === "receiving") return `${slot.percent}%`;
  if (received !== null) return "Your file is here";
  return state.direct === "connected" ? "Connected" : "Connecting";
}

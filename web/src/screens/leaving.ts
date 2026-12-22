import type { SessionState } from "../connection/session";

/** What disconnecting now would cost, or null when nothing would be lost. */
export function lossOnLeave(state: SessionState, savedUrl: string | null): string | null {
  if (state.kind !== "paired") return null;
  const { slot, received } = state.transfer;
  if (isMoving(state)) {
    return slot.kind === "sending"
      ? "The file is still on its way. Disconnecting stops it, and it would have to start again from the beginning."
      : "The file is still arriving. Disconnecting stops it, and it would have to start again from the beginning.";
  }
  if (received !== null && received.url !== savedUrl) {
    return "You have not saved the file you received. Disconnecting removes it from this page.";
  }
  return null;
}

/** Reports whether a file is on the string or being checked right now. */
export function isMoving(state: SessionState): boolean {
  return state.kind === "paired" && ["sending", "receiving", "checking"].includes(state.transfer.slot.kind);
}

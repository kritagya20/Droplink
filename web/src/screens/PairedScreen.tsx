import type { PairedState } from "../connection/session";
import type { Transfer } from "../transfer/transfer";
import { FilePanel } from "./FilePanel";
import { View } from "./View";

interface Props {
  state: PairedState;
  transfer: Transfer;
  problem: string;
  onFiles: (files: File[]) => void;
  onRetry: () => void;
  onLeave: () => void;
}

/** Shown once the creator has let the other device in. */
export function PairedScreen({ state, transfer, problem, onFiles, onRetry, onLeave }: Props) {
  return (
    <View title={titleOf(state)} titleId="paired__status_text">
      {state.direct === "connecting" && (
        <p className="lead" role="status">
          {state.peerOnline
            ? "They are in. Joining your two devices directly…"
            : "The other device went quiet. We will continue as soon as it is back."}
        </p>
      )}
      {state.direct === "stuck" && (
        <>
          <p className="lead" role="alert">
            Your two networks do not allow a direct connection. Some mobile and office networks block it.
          </p>
          <p>
            <strong>What usually helps:</strong> put both devices on the same Wi-Fi, or switch one of them to another network.
          </p>
          {state.role === "creator" ? (
            <button type="button" className="main" data-testid="paired__retry_btn" onClick={onRetry}>
              Try again
            </button>
          ) : (
            <p>Then ask them to press “Try again” on their screen.</p>
          )}
        </>
      )}
      <FilePanel state={state.transfer} transfer={transfer} problem={problem} onFiles={onFiles} />
      {state.direct === "connected" && <Checked verified={state.verified} />}
      <button type="button" className="link" data-testid="paired__leave_btn" onClick={onLeave}>
        Disconnect
      </button>
      {state.transfer.received !== null && <p className="quiet">Save your file first: disconnecting removes it from this page.</p>}
    </View>
  );
}

function Checked({ verified }: { verified: boolean }) {
  return verified ? (
    <p className="seal good" data-testid="paired__verified_text">
      Checked: nobody is in between you.
    </p>
  ) : (
    <p className="seal warn" data-testid="paired__verified_text">
      Not checked, because the code was typed. For anything private, start again with the link or QR code.
    </p>
  );
}

function titleOf({ direct, transfer }: PairedState): string {
  if (direct === "stuck") return "The string will not reach";
  if (direct === "connecting") return "Pulling the string tight";
  const { slot, received, last } = transfer;
  switch (slot.kind) {
    case "incoming":
      return "They have a file for you";
    case "receiving":
    case "checking":
      return "It is on its way to you";
    case "sending":
      return "It is on its way to them";
    case "preparing":
    case "offered":
      return "Holding it out to them";
    case "stopping":
      return "Stopping";
    case "free":
      if (last?.result === "sent" || last?.result === "arrived_anyway") return "Delivered";
      return received === null ? "You are connected" : "It is here";
  }
}

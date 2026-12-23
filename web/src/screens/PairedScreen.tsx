import type { PairedState } from "../connection/session";
import type { Transfer } from "../transfer/transfer";
import { FilePanel } from "./FilePanel";
import { Loader } from "./Loader";
import { View } from "./View";

interface Props {
  state: PairedState;
  transfer: Transfer;
  problem: string;
  onFiles: (files: File[]) => void;
  onRetry: () => void;
  savedUrl: string | null;
  onSaved: (url: string) => void;
}

/** Shown once the creator has let the other device in. */
export function PairedScreen({ state, transfer, problem, onFiles, onRetry, savedUrl, onSaved }: Props) {
  return (
    <View name="paired" title={titleOf(state)}>
      {state.direct === "connecting" && (
        <Loader
          testId="paired__connecting_text"
          text={
            state.peerOnline
              ? "They are in. Joining your two devices directly…"
              : "The other device went quiet. We will continue as soon as it is back."
          }
        />
      )}
      {state.direct === "stuck" && (
        <>
          <p className="lead" role="alert" data-testid="paired__stuck_text">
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
            <p data-testid="paired__askRetry_text">Then ask them to press “Try again” on their screen.</p>
          )}
        </>
      )}
      {state.direct === "connected" && !state.verified && (
        <p className="warn" data-testid="paired__notChecked_text">
          This connection used a typed code, so we could not check the line. For private files, connect with the link or QR
          code instead.
        </p>
      )}
      <FilePanel
        state={state.transfer}
        transfer={transfer}
        problem={problem}
        onFiles={onFiles}
        savedUrl={savedUrl}
        onSaved={onSaved}
      />
    </View>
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

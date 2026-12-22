import type { PairedState } from "../connection/session";
import type { Transfer } from "../transfer/transfer";
import { FilePanel } from "./FilePanel";

interface Props {
  state: PairedState;
  transfer: Transfer;
  onRetry: () => void;
  onLeave: () => void;
}

/** Shown once the creator has let the other device in. */
export function PairedScreen({ state, transfer, onRetry, onLeave }: Props) {
  return (
    <section>
      <h2 data-testid="paired__status_text">{title(state)}</h2>
      {state.direct === "connected" && <Verified verified={state.verified} />}
      {state.direct === "connecting" && (
        <p role="status">
          {state.peerOnline ? "Setting up a direct connection…" : "The other device is away. Waiting for it to come back…"}
        </p>
      )}
      {state.direct === "stuck" && (
        <>
          <p role="alert">
            These two networks do not allow a direct connection. Putting both devices on the same Wi-Fi usually helps.
          </p>
          {state.role === "creator" ? (
            <button type="button" className="main" data-testid="paired__retry_btn" onClick={onRetry}>
              Try again
            </button>
          ) : (
            <p>To try again, use the other device.</p>
          )}
        </>
      )}
      <FilePanel state={state.transfer} transfer={transfer} />
      <button type="button" data-testid="paired__leave_btn" onClick={onLeave}>
        Disconnect
      </button>
    </section>
  );
}

function Verified({ verified }: { verified: boolean }) {
  return verified ? (
    <p className="good" data-testid="paired__verified_text">
      Verified: nobody is in between.
    </p>
  ) : (
    <p className="warn" data-testid="paired__verified_text">
      Not verified, because the code was typed. Use the link or QR code for anything sensitive.
    </p>
  );
}

function title(state: PairedState): string {
  if (state.direct === "connected") return "Connected";
  return state.direct === "stuck" ? "Could not connect" : "Connecting";
}

import { useState } from "react";
import type { JoinPrompt, SessionState } from "../connection/session";
import { Countdown } from "./Countdown";
import { showCode } from "./HomeScreen";
import { QrCode } from "./QrCode";

interface Props {
  state: Extract<SessionState, { kind: "hosting" }>;
  onAnswer: (answer: "approve" | "deny") => void;
  onLeave: () => void;
}

/** The creator's screen: share the invitation, then answer whoever asks. */
export function HostScreen({ state, onAnswer, onLeave }: Props) {
  if (state.request !== null) return <RequestPrompt request={state.request} onAnswer={onAnswer} />;
  return (
    <section>
      <h2>Invite the other device</h2>
      <QrCode text={state.link} label="QR code with the invitation link" />
      <CopyLink link={state.link} />
      <p>Or type this code there. A typed code works, but only the link or QR code lets us check for tampering.</p>
      <p className="code" data-testid="host__code_text">
        {showCode(state.code)}
      </p>
      <p role="status">
        {state.online ? (
          <>
            Waiting. Valid for <Countdown until={state.expiresAt} />
          </>
        ) : (
          "Connection lost. Reconnecting…"
        )}
      </p>
      <button type="button" data-testid="host__cancel_btn" onClick={onLeave}>
        Cancel
      </button>
    </section>
  );
}

function RequestPrompt({ request, onAnswer }: { request: JoinPrompt; onAnswer: Props["onAnswer"] }) {
  return (
    <section role="alert">
      <h2>Someone wants to connect</h2>
      <p>Their screen must show this number:</p>
      <p className="code" data-testid="host__check_text">
        {request.check}
      </p>
      <p>If you cannot confirm it, refuse.</p>
      <button
        type="button"
        className="main"
        data-testid="host__approve_btn"
        disabled={request.answered}
        onClick={() => onAnswer("approve")}
      >
        The number matches, let them in
      </button>
      <button type="button" data-testid="host__deny_btn" disabled={request.answered} onClick={() => onAnswer("deny")}>
        Refuse
      </button>
      <p className="note">
        <Countdown until={request.expiresAt} /> left to answer
      </p>
    </section>
  );
}

function CopyLink({ link }: { link: string }) {
  const [note, setNote] = useState("");
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(link);
      setNote("Copied. Send it only to the person you want to connect with.");
    } catch {
      setNote("Copying is blocked here. Use the QR code or the typed code.");
    }
  };
  return (
    <>
      <button type="button" className="main" data-testid="host__copyLink_btn" onClick={() => void copy()}>
        Copy link
      </button>
      <p className="note" role="status">
        {note}
      </p>
    </>
  );
}

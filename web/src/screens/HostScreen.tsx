import { useEffect, useState } from "react";
import type { JoinPrompt, SessionState } from "../connection/session";
import { Countdown } from "./Countdown";
import { FileCard } from "./FileCard";
import { showCode } from "./HomeScreen";
import { QrCode } from "./QrCode";
import { View } from "./View";

interface Props {
  state: Extract<SessionState, { kind: "hosting" }>;
  /** The file that goes out once they are here, if one was chosen. */
  file: { name: string; size: number } | null;
  onAnswer: (answer: "approve" | "deny") => void;
  onLeave: () => void;
}

/** The creator's screen: share the invitation, then answer whoever asks. */
export function HostScreen({ state, file, onAnswer, onLeave }: Props) {
  if (state.request !== null) return <RequestPrompt request={state.request} onAnswer={onAnswer} />;
  return (
    <View name="host" title={file === null ? "Bring them here" : "Now bring them here"}>
      <div className="share">
        <div>
          {file !== null && <FileCard {...file} />}
          <p className="lead">
            <strong>Keep this page open.</strong>{" "}
            {file === null ? "The link brings them straight to this device, so it stops working if you close the page." : "The file is still on your device and leaves from here."}
          </p>
          <ShareLink link={state.link} />
          <p role="status" className="quiet" data-testid="host__status_text">
            {state.online ? (
              <>
                Works for one person, for the next <Countdown until={state.expiresAt} testId="host__timeLeft_text" />.
              </>
            ) : (
              "Your connection dropped. Getting it back…"
            )}
          </p>
          <button type="button" data-testid="host__cancel_btn" onClick={onLeave}>
            Cancel
          </button>
        </div>
        <div className="ways">
          <QrCode text={state.link} label="QR code with the invitation link" />
          <div>
            <h2 data-testid="host__qr_heading">Are they next to you?</h2>
            <p>Let them scan this with their phone’s camera.</p>
            <h2 data-testid="host__code_heading">On the phone with them?</h2>
            <p>Read them this code:</p>
            <p className="code" data-testid="host__code_text">
              {showCode(state.code)}
            </p>
            <p className="quiet">With a typed code we cannot check that nobody is in between.</p>
          </div>
        </div>
      </div>
    </View>
  );
}

function RequestPrompt({ request, onAnswer }: { request: JoinPrompt; onAnswer: Props["onAnswer"] }) {
  return (
    <View name="host" title="Is this them?">
      <p className="lead">Someone opened your invitation. Ask what number they see. It should be:</p>
      <p className="number" data-testid="host__check_text">
        {request.check}
      </p>
      <button
        type="button"
        className="main"
        data-testid="host__approve_btn"
        disabled={request.answered}
        onClick={() => onAnswer("approve")}
      >
        Same number, let them in
      </button>
      <button type="button" data-testid="host__deny_btn" disabled={request.answered} onClick={() => onAnswer("deny")}>
        Not the same, or not sure
      </button>
      <p className="quiet">
        They get nothing until you answer. <Countdown until={request.expiresAt} testId="host__requestTimeLeft_text" /> left.
      </p>
    </View>
  );
}

function ShareLink({ link }: { link: string }) {
  const [note, setNote] = useState("");
  const [copied, setCopied] = useState(0);
  useEffect(() => {
    if (copied === 0) return;
    const timer = setTimeout(() => setCopied(0), 2_000);
    return () => clearTimeout(timer);
  }, [copied]);
  const canShare = typeof navigator.share === "function";
  const share = async () => {
    try {
      await navigator.share({ url: link });
    } catch {
      // Closing the share menu is not a problem worth a message.
    }
  };
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(link);
      // Counting restarts the two seconds when it is pressed again.
      setCopied((times) => times + 1);
      setNote("Copied. Paste it in your chat with them, and with nobody else.");
    } catch {
      setNote("Your browser blocked copying. Use the QR code or the typed code instead.");
    }
  };
  return (
    <>
      <div className="row even">
        {canShare && (
          <button type="button" className="main" data-testid="host__share_btn" onClick={() => void share()}>
            Send the link
          </button>
        )}
        <button
          type="button"
          className={canShare ? undefined : "main"}
          data-testid="host__copyLink_btn"
          onClick={() => void copy()}
        >
          {copied > 0 ? "Copied ✓" : "Copy the link"}
        </button>
      </div>
      <p className="quiet" role="status" data-testid="host__copyResult_text">
        {note}
      </p>
    </>
  );
}

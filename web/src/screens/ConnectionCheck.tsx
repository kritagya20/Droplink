import { useRef, useState } from "react";
import { checkEcho, type EchoResult } from "../connection/echoCheck";
import { websocketUrl } from "../connection/serverUrl";

type Status =
  | { kind: "idle" }
  | { kind: "checking" }
  | { kind: "done"; result: EchoResult }
  | { kind: "config_error"; message: string };

const failureText: Record<Exclude<EchoResult, { ok: true }>["reason"], string> = {
  timeout: "No reply in time. The server may be down.",
  closed: "The server closed the connection.",
  wrong_reply: "The server replied with something unexpected.",
  error: "Could not connect to the server.",
};

/** Phase 0 screen: one button that proves the site can reach the server. */
export function ConnectionCheck() {
  const [status, setStatus] = useState<Status>({ kind: "idle" });
  // A ref changes at once, unlike state, so a double tap cannot start two checks.
  const busy = useRef(false);

  const runCheck = async () => {
    if (busy.current) return;
    busy.current = true;

    let url: string;
    try {
      url = websocketUrl(import.meta.env.VITE_SERVER_URL);
    } catch (err: unknown) {
      setStatus({ kind: "config_error", message: err instanceof Error ? err.message : "Bad server setting" });
      busy.current = false;
      return;
    }

    setStatus({ kind: "checking" });
    const result = await checkEcho(url);
    setStatus({ kind: "done", result });
    busy.current = false;
  };

  return (
    <main style={{ fontFamily: "system-ui, sans-serif", maxWidth: 480, margin: "4rem auto", padding: "0 1rem" }}>
      <h1>Droplink</h1>
      <p>Connection check: sends one message to the server and waits for it to come back.</p>
      <button
        type="button"
        data-testid="connectionCheck__run_btn"
        onClick={() => void runCheck()}
        disabled={status.kind === "checking"}
      >
        {status.kind === "checking" ? "Checking…" : "Check connection"}
      </button>
      <p role="status" aria-live="polite" data-testid="connectionCheck__result_text">
        {statusText(status)}
      </p>
    </main>
  );
}

/** Turns the current status into the text shown on screen. */
function statusText(status: Status): string {
  switch (status.kind) {
    case "idle":
      return "";
    case "checking":
      return "Connecting… If the server was asleep, this can take about a minute.";
    case "config_error":
      return `Setup problem: ${status.message}`;
    case "done":
      return status.result.ok
        ? `Connected. Echo came back in ${status.result.roundTripMs} ms.`
        : failureText[status.result.reason];
  }
}

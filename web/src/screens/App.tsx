import { useEffect, useState, useSyncExternalStore } from "react";
import { parseInviteHash, type Invite } from "../connection/invite";
import type { Session, SessionState } from "../connection/session";
import { Countdown } from "./Countdown";
import { endText } from "./endReasons";
import { SaveFile } from "./FilePanel";
import { HomeScreen } from "./HomeScreen";
import { HostScreen } from "./HostScreen";
import { PairedScreen } from "./PairedScreen";

interface Props {
  session: Session;
  /** What followed the # when the page opened. */
  firstHash: string;
  /** Reads what follows the # now, and removes it from the address. */
  takeHash: () => string;
}

/** Shows the screen for the session's current state. */
export function App({ session, firstHash, takeHash }: Props) {
  const state = useSyncExternalStore(session.subscribe, session.getState);
  const { invite, damaged, forget } = useInvite(firstHash, takeHash);

  useEffect(() => {
    const wake = () => {
      if (document.visibilityState === "visible") session.wake();
    };
    const leave = (event: PageTransitionEvent) => {
      // A kept page may come back; a closed one never does, so free the room.
      if (!event.persisted) session.leave();
    };
    document.addEventListener("visibilitychange", wake);
    window.addEventListener("online", wake);
    window.addEventListener("pagehide", leave);
    // A file dropped beside the drop area would otherwise replace the page.
    window.addEventListener("dragover", ignoreDrop);
    window.addEventListener("drop", ignoreDrop);
    return () => {
      document.removeEventListener("visibilitychange", wake);
      window.removeEventListener("online", wake);
      window.removeEventListener("pagehide", leave);
      window.removeEventListener("dragover", ignoreDrop);
      window.removeEventListener("drop", ignoreDrop);
    };
  }, [session]);

  const join = (chosen: Invite) => {
    forget();
    session.join(chosen);
  };

  return (
    <main>
      <h1>Droplink</h1>
      {damaged && state.kind === "idle" && (
        <p className="warn" role="alert">
          That link is incomplete. Ask for it again, and copy all of it.
        </p>
      )}
      {state.kind === "idle" ? (
        <HomeScreen invite={invite} onCreate={() => session.create()} onJoin={join} onForgetInvite={forget} />
      ) : (
        <ActiveScreen state={state} session={session} />
      )}
    </main>
  );
}

function ignoreDrop(event: Event): void {
  event.preventDefault();
}

function ActiveScreen({ state, session }: { state: Exclude<SessionState, { kind: "idle" }>; session: Session }) {
  const leave = () => session.leave();
  switch (state.kind) {
    case "connecting":
      return (
        <section>
          <h2>Connecting</h2>
          <p role="status">
            {state.slow ? "Waking the server. This can take about a minute." : "Contacting the server…"}
          </p>
          <button type="button" data-testid="connecting__cancel_btn" onClick={leave}>
            Cancel
          </button>
        </section>
      );
    case "hosting":
      return <HostScreen state={state} onAnswer={(answer) => session.answer(answer)} onLeave={leave} />;
    case "asking":
      return (
        <section>
          <h2>Waiting to be let in</h2>
          <p>The other screen must show this number:</p>
          <p className="code" data-testid="asking__check_text">
            {state.check}
          </p>
          <p role="status">
            {state.creatorOnline ? "Ask them to approve. " : "The other device is away. Ask them to open the page again. "}
            <Countdown until={state.expiresAt} /> left
          </p>
          <button type="button" data-testid="asking__cancel_btn" onClick={leave}>
            Cancel
          </button>
        </section>
      );
    case "paired":
      return (
        <PairedScreen
          state={state}
          transfer={session.transfer}
          onRetry={() => session.retryDirect()}
          onLeave={leave}
        />
      );
    case "ended": {
      const { title, text } = endText(state.reason);
      return (
        <section role="alert">
          <h2 data-testid="ended__title_text">{title}</h2>
          <p>{text}</p>
          {state.received !== null && <SaveFile file={state.received} />}
          <button type="button" className="main" data-testid="ended__home_btn" onClick={leave}>
            Back to start
          </button>
        </section>
      );
    }
  }
}

/** Reads an invitation now, and again if another link is opened in this tab. */
function useInvite(firstHash: string, takeHash: () => string) {
  const [hash, setHash] = useState(firstHash);
  useEffect(() => {
    const read = () => {
      const next = takeHash();
      if (next !== "") setHash(next);
    };
    window.addEventListener("hashchange", read);
    return () => window.removeEventListener("hashchange", read);
  }, [takeHash]);
  const invite = hash === "" ? null : parseInviteHash(hash);
  return { invite, damaged: hash !== "" && invite === null, forget: () => setHash("") };
}

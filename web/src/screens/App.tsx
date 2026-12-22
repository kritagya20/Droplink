import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { parseInviteHash, type Invite } from "../connection/invite";
import type { Session, SessionState } from "../connection/session";
import { Countdown } from "./Countdown";
import { endText } from "./endReasons";
import { SaveFile } from "./FilePanel";
import { HomeScreen } from "./HomeScreen";
import { HostScreen } from "./HostScreen";
import { HowItWorks } from "./HowItWorks";
import { LeaveButton } from "./LeaveButton";
import { isMoving, lossOnLeave } from "./leaving";
import { LineStatus } from "./LineStatus";
import { PairedScreen } from "./PairedScreen";
import { problemWith, useDrop } from "./pickFile";
import { sceneOf, tabTitle } from "./scene";
import { StringPhone } from "./StringPhone";
import { View } from "./View";

interface Props {
  session: Session;
  /** What followed the # when the page opened. */
  firstHash: string;
  /** Reads what follows the # now, and removes it from the address. */
  takeHash: () => string;
}

/** The page: the picture on one side, the current step on the other. */
export function App({ session, firstHash, takeHash }: Props) {
  const state = useSyncExternalStore(session.subscribe, session.getState);
  const { invite, damaged, forget } = useInvite(firstHash, takeHash);
  const [problem, setProblem] = useState("");
  const [savedUrl, setSavedUrl] = useState<string | null>(null);
  useSessionEvents(session);
  useEffect(() => {
    document.title = tabTitle(state);
  }, [state]);
  useLeaveWarning(state);

  const pick = useCallback(
    (files: File[]) => {
      const found = problemWith(files);
      setProblem(found);
      const [file] = files;
      if (found !== "" || file === undefined) return;
      // The file waits in the session and is offered once someone is let in.
      if (session.getState().kind === "idle") session.create();
      session.transfer.send(file);
    },
    [session],
  );
  const canDrop = (state.kind === "idle" && invite === null) || (state.kind === "paired" && state.transfer.slot.kind === "free");
  const dropping = useDrop(canDrop ? pick : null);

  const join = (chosen: Invite) => {
    forget();
    session.join(chosen);
  };
  const scene = sceneOf(state);
  return (
    <>
      <header className={`stage ${scene.mood}`}>
        <div className="bar">
          <p className="brand">Droplink</p>
          {state.kind === "paired" && (
            <LeaveButton loss={lossOnLeave(state, savedUrl)} onLeave={() => session.leave()} />
          )}
        </div>
        <div className="picture">
          <StringPhone scene={scene} />
          {scene.checked !== null && <LineStatus verified={scene.checked} />}
        </div>
      </header>
      <main>
        {state.kind === "idle" ? (
          <HomeScreen
            invite={invite}
            damagedLink={damaged}
            problem={problem}
            onFiles={pick}
            onCreate={() => session.create()}
            onJoin={join}
            onForgetInvite={forget}
          />
        ) : (
          <ActiveScreen
            state={state}
            session={session}
            problem={problem}
            onFiles={pick}
            savedUrl={savedUrl}
            onSaved={setSavedUrl}
          />
        )}
        <footer>
          <HowItWorks />
        </footer>
      </main>
      {dropping && (
        <div className="dropping" aria-hidden="true">
          Let go to send it
        </div>
      )}
    </>
  );
}

interface ActiveProps {
  state: Exclude<SessionState, { kind: "idle" }>;
  session: Session;
  problem: string;
  onFiles: (files: File[]) => void;
  /** The last received file that the person saved. */
  savedUrl: string | null;
  onSaved: (url: string) => void;
}

function ActiveScreen({ state, session, problem, onFiles, savedUrl, onSaved }: ActiveProps) {
  const leave = () => session.leave();
  switch (state.kind) {
    case "connecting":
      return (
        <View title="One moment">
          <p className="lead" role="status">
            {state.slow
              ? "Our server was asleep and is waking up. That can take a minute, but only the first time."
              : "Setting things up…"}
          </p>
          <button type="button" data-testid="connecting__cancel_btn" onClick={leave}>
            Cancel
          </button>
        </View>
      );
    case "hosting":
      return (
        <HostScreen
          state={state}
          file={session.transfer.state().next}
          onAnswer={(answer) => session.answer(answer)}
          onLeave={leave}
        />
      );
    case "asking":
      return (
        <View title="Tell them your number">
          <p className="lead">They need it to know that it is really you:</p>
          <p className="number" data-testid="asking__check_text">
            {state.check}
          </p>
          <p role="status">
            {state.creatorOnline
              ? "Waiting for them to let you in. "
              : "Their page is closed or asleep. Ask them to open it again. "}
            <Countdown until={state.expiresAt} /> left.
          </p>
          <button type="button" data-testid="asking__cancel_btn" onClick={leave}>
            Cancel
          </button>
        </View>
      );
    case "paired":
      return (
        <PairedScreen
          state={state}
          transfer={session.transfer}
          problem={problem}
          onFiles={onFiles}
          savedUrl={savedUrl}
          onSaved={onSaved}
          onRetry={() => session.retryDirect()}
        />
      );
    case "ended": {
      const { title, text } = endText(state.reason);
      return (
        <View title={title} titleId="ended__title_text">
          <p className="lead" role="alert">
            {text}
          </p>
          {state.received !== null && <SaveFile file={state.received} saved={state.received.url === savedUrl} onSaved={onSaved} />}
          <button
            type="button"
            className={state.received === null ? "main" : undefined}
            data-testid="ended__home_btn"
            onClick={leave}
          >
            Start over
          </button>
          {state.received !== null && state.received.url !== savedUrl && (
            <p className="quiet">Save your file first: starting over removes it from this page.</p>
          )}
        </View>
      );
    }
  }
}

/** Wakes the session when the page returns, and frees the room when it closes. */
function useSessionEvents(session: Session): void {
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
    return () => {
      document.removeEventListener("visibilitychange", wake);
      window.removeEventListener("online", wake);
      window.removeEventListener("pagehide", leave);
    };
  }, [session]);
}

/** Asks before closing a page that is moving a file, because closing it drops the string. */
function useLeaveWarning(state: SessionState): void {
  const moving = isMoving(state);
  useEffect(() => {
    if (!moving) return;
    const ask = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", ask);
    return () => window.removeEventListener("beforeunload", ask);
  }, [moving]);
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

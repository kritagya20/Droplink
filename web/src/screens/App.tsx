import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { parseInviteHash, type Invite } from "../connection/invite";
import type { Session, SessionState } from "../connection/session";
import { Countdown } from "./Countdown";
import { Dialog } from "./Dialog";
import { endText } from "./endReasons";
import { SaveFile } from "./FilePanel";
import { Footer } from "./Footer";
import { HomeScreen } from "./HomeScreen";
import { HomeSections } from "./HomeSections";
import { HostScreen } from "./HostScreen";
import { LeaveButton } from "./LeaveButton";
import { isMoving, lossOnLeave } from "./leaving";
import { LineStatus } from "./LineStatus";
import { ServerLoader } from "./Loader";
import { PairedScreen } from "./PairedScreen";
import { problemWith, useDrop } from "./pickFile";
import { Questions } from "./Questions";
import { sceneOf, tabTitle } from "./scene";
import { StringPhone } from "./StringPhone";
import { ThemeButton } from "./ThemeButton";
import { isTrouble } from "./trouble";
import { TroubleScreen } from "./TroubleScreen";
import { View } from "./View";

interface Props {
  session: Session;
  /** What followed the # when the page opened. */
  firstHash: string;
  /** Reads what follows the # now, and removes it from the address. */
  takeHash: () => string;
  /** Whether the server works right now. */
  checkServer: () => Promise<boolean>;
}

/** The page: the picture on top, the current step below, and more to read on the first screen. */
export function App({ session, firstHash, takeHash, checkServer }: Props) {
  const state = useSyncExternalStore(session.subscribe, session.getState);
  const { invite, damaged, forget } = useInvite(firstHash, takeHash);
  const [problem, setProblem] = useState("");
  const [savedUrl, setSavedUrl] = useState<string | null>(null);
  useSessionEvents(session);
  /** Repeats what the person asked for, with the same file, after our server failed. */
  const again = useRef<() => void>(() => undefined);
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
      if (session.getState().kind !== "idle") return session.transfer.send(file);
      // The file waits in the session and is offered once someone is let in.
      again.current = () => {
        session.create();
        session.transfer.send(file);
      };
      again.current();
    },
    [session],
  );
  const canDrop = (state.kind === "idle" && invite === null) || (state.kind === "paired" && state.transfer.slot.kind === "free");
  const dropping = useDrop(canDrop ? pick : null);

  const join = (chosen: Invite) => {
    forget();
    again.current = () => session.join(chosen);
    again.current();
  };
  const create = () => {
    again.current = () => session.create();
    again.current();
  };
  const retry = () => {
    session.leave();
    again.current();
  };
  const scene = sceneOf(state);
  const home = state.kind === "idle" && invite === null;
  const questions = useRef<HTMLDialogElement>(null);
  return (
    <>
      <header className={`stage ${scene.mood}`} data-testid="header__container_section">
        <div className="wrap bar">
          <p className="brand" data-testid="header__brand_text">
            Droplink
          </p>
          <div className="tools">
            {home && <HomeMenu />}
            <ThemeButton />
            {state.kind === "paired" && (
              <LeaveButton loss={lossOnLeave(state, savedUrl)} onLeave={() => session.leave()} />
            )}
          </div>
        </div>
        <div className="wrap picture">
          <StringPhone scene={scene} />
          {scene.checked !== null && <LineStatus verified={scene.checked} />}
        </div>
      </header>
      <main className={home ? "hero" : "step"} data-testid="main__container_section">
        {state.kind === "idle" ? (
          <HomeScreen
            invite={invite}
            damagedLink={damaged}
            problem={problem}
            onFiles={pick}
            onCreate={create}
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
            checkServer={checkServer}
            onRetry={retry}
          />
        )}
      </main>
      {home && <HomeSections />}
      <Footer onQuestions={() => (home ? goTo("questions") : questions.current?.showModal())} />
      {/* During a session, answers open on top, so nobody has to leave the page to read them. */}
      <Dialog dialog={questions} name="answers" title="Good questions">
        <Questions name="answers" level="h3" />
      </Dialog>
      {dropping && (
        <div className="dropping" aria-hidden="true" data-testid="file__drop_overlay">
          Let go to send it
        </div>
      )}
    </>
  );
}

/** Scrolls by script, because an address with a # would be read as an invitation. */
function goTo(id: string): void {
  const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  document.getElementById(id)?.scrollIntoView({ behavior: still ? "auto" : "smooth" });
}

function HomeMenu() {
  return (
    <nav aria-label="On this page" data-testid="menu__container_nav">
      <button type="button" className="link" data-testid="menu__how_btn" onClick={() => goTo("how")}>
        How it works
      </button>
      <button type="button" className="link" data-testid="menu__questions_btn" onClick={() => goTo("questions")}>
        Questions
      </button>
      <button type="button" className="link" data-testid="menu__maker_btn" onClick={() => goTo("maker")}>
        Who made it
      </button>
    </nav>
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
  checkServer: () => Promise<boolean>;
  onRetry: () => void;
}

function ActiveScreen({ state, session, problem, onFiles, savedUrl, onSaved, checkServer, onRetry }: ActiveProps) {
  const leave = () => session.leave();
  switch (state.kind) {
    case "connecting":
      return (
        <View name="connecting" title="One moment">
          <ServerLoader slow={state.slow} />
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
        <View name="asking" title="Tell them your number">
          <p className="lead">They need it to know that it is really you:</p>
          <p className="number" data-testid="asking__check_text">
            {state.check}
          </p>
          <p role="status" data-testid="asking__status_text">
            {state.creatorOnline
              ? "Waiting for them to let you in. "
              : "Their page is closed or asleep. Ask them to open it again. "}
            <Countdown until={state.expiresAt} testId="asking__timeLeft_text" /> left.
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
      // A received file must stay on screen to be saved, so then the simpler text below is enough.
      if (isTrouble(state.reason) && state.received === null) {
        return <TroubleScreen reason={state.reason} checkServer={checkServer} onRetry={onRetry} onHome={leave} />;
      }
      const { title, text } = endText(state.reason);
      return (
        <View name="ended" title={title}>
          <p className="lead" role="alert" data-testid="ended__reason_text">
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
            <p className="quiet" data-testid="ended__saveFirst_text">
              Save your file first: starting over removes it from this page.
            </p>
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

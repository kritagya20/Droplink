import { useEffect, useState, type ReactNode } from "react";
import { extensionOf } from "../transfer/fileName";
import type { Outcome, ReceivedFile, Slot, Transfer, TransferState } from "../transfer/transfer";
import { FileCard } from "./FileCard";
import { Loader } from "./Loader";
import { FileButton } from "./pickFile";
import { sizeText } from "./sizeText";
import { addSample, timeLeft, type Sample } from "./timeLeft";

interface Props {
  state: TransferState;
  transfer: Transfer;
  problem: string;
  onFiles: (files: File[]) => void;
  savedUrl: string | null;
  onSaved: (url: string) => void;
}

/** Everything about sending and receiving one file. */
export function FilePanel({ state, transfer, problem, onFiles, savedUrl, onSaved }: Props) {
  const { slot, last, next, received } = state;
  useAwake(slot.kind === "sending" || slot.kind === "receiving");
  const canPick = slot.kind === "free" && next === null;
  return (
    <>
      {received !== null && <SaveFile file={received} saved={received.url === savedUrl} onSaved={onSaved} />}
      {last !== null && <LastResult last={last} onAgain={(file) => transfer.send(file)} />}
      <Current slot={slot} transfer={transfer} replacesFile={received !== null && received.url !== savedUrl} />
      {next !== null && (
        <div className="block" data-testid="file__next_section">
          <FileCard {...next} />
          <p className="quiet">Ready. We will offer it to them as soon as we can.</p>
          <button type="button" data-testid="file__forgetNext_btn" onClick={() => transfer.forgetNext()}>
            Do not send it
          </button>
        </div>
      )}
      {/* Hidden instead of removed: a phone may reconnect while its file chooser is open. */}
      <div className="block" hidden={!canPick} data-testid="file__pick_section">
        <FileButton
          label={last === null && received === null ? "Choose a file" : "Send another file"}
          main={received === null}
          onFiles={onFiles}
        />
        <p className="quiet dropHint">or drop it anywhere on this page. Up to 50 MB.</p>
        {last === null && received === null && <p className="quiet">Waiting for something from them? It will show up here.</p>}
        {problem !== "" && (
          <p className="warn" role="alert" data-testid="file__problem_text">
            {problem}
          </p>
        )}
      </div>
    </>
  );
}

/** Lets a person save a file that arrived; it is never opened here. */
export function SaveFile({ file, saved, onSaved }: { file: ReceivedFile; saved: boolean; onSaved: (url: string) => void }) {
  return (
    <div className="block" data-testid="file__received_section">
      <FileCard {...file} />
      <a
        className={saved ? "button" : "button main"}
        href={file.url}
        download={file.name}
        data-testid="file__save_link"
        onClick={() => onSaved(file.url)}
      >
        {saved ? "Save it again" : "Save to this device"}
      </a>
      <p className="quiet" role="status" data-testid="file__received_text">
        {saved
          ? "Look in your downloads. If it is not there, save it again before you close this page."
          : "Every byte arrived. We cannot tell if it is safe, so open it only if you trust the sender."}
      </p>
    </div>
  );
}

function Current({ slot, transfer, replacesFile }: { slot: Slot; transfer: Transfer; replacesFile: boolean }) {
  const cancel = (
    <button type="button" data-testid="file__cancel_btn" onClick={() => transfer.cancel()}>
      Cancel
    </button>
  );
  switch (slot.kind) {
    case "free":
      return null;
    case "incoming":
      return (
        <div className="block" data-testid="file__current_section">
          <FileCard name={slot.name} size={slot.size} />
          {slot.type.warning !== null && (
            <p className="warn" role="alert" data-testid="file__warning_text">
              {slot.type.warning}
            </p>
          )}
          {replacesFile && (
            <p className="warn" data-testid="file__saveFirst_text">
              Save the file above first. Accepting this one removes it.
            </p>
          )}
          <button
            type="button"
            // A risky file should not have the more inviting button.
            className={slot.type.warning === null ? "main" : undefined}
            data-testid="file__accept_btn"
            disabled={!slot.ready}
            onClick={() => transfer.accept()}
          >
            Accept {extensionOf(slot.name) === "" ? "this file" : `this .${extensionOf(slot.name)} file`}
          </button>
          <button type="button" data-testid="file__reject_btn" onClick={() => transfer.cancel()}>
            No thanks
          </button>
          <p className="quiet">Nothing has been sent yet.</p>
        </div>
      );
    case "sending":
    case "receiving":
      return <Moving key={slot.kind} slot={slot}>{cancel}</Moving>;
    default:
      return (
        <div className="block" data-testid="file__current_section">
          <FileCard name={slot.name} size={slot.size} />
          <Loader text={stepTexts[slot.kind]} testId="file__step_text" />
          {slot.kind !== "stopping" && cancel}
        </div>
      );
  }
}

const stepTexts = {
  preparing: "Getting it ready…",
  offered: "Waiting for them to accept. Nothing moves until they do.",
  checking: "Making sure every byte is right…",
  stopping: "Letting the other device know…",
};

function Moving({ slot, children }: { slot: Extract<Slot, { percent: number }>; children: ReactNode }) {
  const { percent, size, name, kind } = slot;
  const bytes = (size * percent) / 100;
  const [samples, setSamples] = useState<Sample[]>([]);
  useEffect(() => {
    setSamples((old) => addSample(old, { at: performance.now(), bytes }));
  }, [bytes]);
  const left = timeLeft(samples, size);
  return (
    <div className="block" data-testid="file__current_section">
      <FileCard name={name} size={size} />
      <progress
        max={100}
        value={percent}
        aria-label={kind === "sending" ? "Sending" : "Receiving"}
        data-testid="file__moving_progress"
      />
      <p className="progressText" data-testid="file__progress_text">
        {percent === 100 ? (
          "All sent. They are checking it…"
        ) : (
          <>
            <strong>{percent}%</strong> {sizeText(bytes)} of {sizeText(size)}
            {left !== "" && `, ${left}`}
          </>
        )}
      </p>
      <p className="quiet">Both of you: keep this page open and the screen on.</p>
      {children}
    </div>
  );
}

function LastResult({ last, onAgain }: { last: Outcome; onAgain: (file: File) => void }) {
  const { file } = last;
  const good = last.result === "sent" || last.result === "arrived_anyway";
  return (
    <div className="block" data-testid="file__result_section">
      <p className={good ? "good" : "warn"} role="status" data-testid="file__result_text">
        <bdi className="fileName">{last.name}</bdi> {resultTexts[last.result]}
      </p>
      {file !== null && (
        <button type="button" data-testid="file__again_btn" onClick={() => onAgain(file)}>
          Offer it again
        </button>
      )}
    </div>
  );
}

const resultTexts: Record<Outcome["result"], string> = {
  sent: "arrived, every byte of it. They still need to save it, so give them a moment before you disconnect.",
  arrived_anyway: "had already arrived when you cancelled.",
  refused: "was turned down.",
  withdrawn: "was taken back before you answered.",
  you_stopped: "was cancelled.",
  they_stopped: "was cancelled on the other side.",
  interrupted: "did not make it, because the connection dropped.",
  damaged: "arrived damaged, so it was thrown away.",
  read_failed: "could not be read on the sender’s device. It may have been moved or changed.",
  empty: "is empty.",
  too_big: "is over 50 MB.",
  too_many: "has to wait: that was a lot of offers. Try again in a minute.",
  no_memory: "does not fit in this device’s free memory. Close some apps, then ask for it again.",
};

/** Keeps the screen on while a file moves, where the browser allows it. */
function useAwake(active: boolean): void {
  useEffect(() => {
    if (!active || !("wakeLock" in navigator)) return;
    let lock: WakeLockSentinel | null = null;
    let done = false;
    const ask = async () => {
      if (document.visibilityState !== "visible") return;
      try {
        lock = await navigator.wakeLock.request("screen");
        if (done) await lock.release();
      } catch {
        // Refused, for example on low battery; the transfer works without it.
      }
    };
    void ask();
    document.addEventListener("visibilitychange", ask);
    return () => {
      done = true;
      document.removeEventListener("visibilitychange", ask);
      void lock?.release();
    };
  }, [active]);
}

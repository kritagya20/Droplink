import { useEffect, useRef, useState, type DragEvent } from "react";
import type { Outcome, ReceivedFile, Slot, Transfer, TransferState } from "../transfer/transfer";
import { sizeText } from "./sizeText";

interface Props {
  state: TransferState;
  transfer: Transfer;
}

/** Everything about sending and receiving one file. */
export function FilePanel({ state, transfer }: Props) {
  const { slot, last, next, received } = state;
  useAwake(slot.kind === "sending" || slot.kind === "receiving");
  return (
    <>
      {received !== null && <SaveFile file={received} />}
      {last !== null && <LastResult last={last} onAgain={(file) => transfer.send(file)} />}
      <Current slot={slot} transfer={transfer} replacesFile={received !== null} />
      {next !== null && (
        <div className="block">
          <p>
            Next: <bdi className="file">{next.name}</bdi> ({sizeText(next.size)}) will be offered when it can be.
          </p>
          <button type="button" data-testid="file__forgetNext_btn" onClick={() => transfer.forgetNext()}>
            Do not send it
          </button>
        </div>
      )}
      <Picker hidden={slot.kind !== "free" || next !== null} onPick={(file) => transfer.send(file)} />
    </>
  );
}

/** Lets a person save a file that arrived; it is never opened here. */
export function SaveFile({ file }: { file: ReceivedFile }) {
  return (
    <div className="block">
      <p className="good" role="status" data-testid="file__received_text">
        Arrived complete: <bdi className="file">{file.name}</bdi> ({sizeText(file.size)})
      </p>
      <a className="button main" href={file.url} download={file.name} data-testid="file__save_btn">
        Save file
      </a>
      <p className="note">Complete does not mean safe. Open it only if you trust the sender.</p>
    </div>
  );
}

function Current({ slot, transfer, replacesFile }: { slot: Slot; transfer: Transfer; replacesFile: boolean }) {
  const cancel = (
    <button type="button" data-testid="file__cancel_btn" onClick={() => transfer.cancel()}>
      Cancel transfer
    </button>
  );
  switch (slot.kind) {
    case "free":
      return null;
    case "incoming":
      return (
        <div className="block">
          <h3>They want to send you a file</h3>
          <p>
            <bdi className="file" data-testid="file__name_text">
              {slot.name}
            </bdi>
          </p>
          <p data-testid="file__type_text">
            {slot.type.label}
            {slot.extension === "" ? ", no extension" : <>, ends in <strong>.{slot.extension}</strong></>}, {sizeText(slot.size)}
          </p>
          {slot.type.warning !== null && (
            <p className="warn" role="alert" data-testid="file__warning_text">
              {slot.type.warning}
            </p>
          )}
          {replacesFile && <p className="warn">Save the file above first. Accepting this one removes it.</p>}
          <button
            type="button"
            className="main"
            data-testid="file__accept_btn"
            disabled={!slot.ready}
            onClick={() => transfer.accept()}
          >
            Accept file
          </button>
          <button type="button" data-testid="file__reject_btn" onClick={() => transfer.cancel()}>
            Refuse
          </button>
        </div>
      );
    case "sending":
    case "receiving": {
      const label = slot.kind === "sending" ? "Sending" : "Receiving";
      const waiting = slot.kind === "sending" && slot.percent === 100;
      return (
        <div className="block">
          <p>
            {label} <bdi className="file">{slot.name}</bdi> ({sizeText(slot.size)})
          </p>
          <progress max={100} value={slot.percent} aria-label={label} />
          <p data-testid="file__progress_text">
            {waiting ? "Waiting for the other device to finish…" : `${slot.percent}%. Keep this page open.`}
          </p>
          {cancel}
        </div>
      );
    }
    default:
      return (
        <div className="block">
          <p role="status" data-testid="file__step_text">
            {stepTexts[slot.kind]} <bdi className="file">{slot.name}</bdi> ({sizeText(slot.size)})
          </p>
          {slot.kind !== "stopping" && cancel}
        </div>
      );
  }
}

const stepTexts = {
  preparing: "Reading",
  offered: "Waiting for them to accept",
  checking: "Checking",
  stopping: "Stopping",
};

function LastResult({ last, onAgain }: { last: Outcome; onAgain: (file: File) => void }) {
  const { file } = last;
  const good = last.result === "sent" || last.result === "arrived_anyway";
  return (
    <div className="block">
      <p className={good ? "good" : "warn"} role="status" data-testid="file__result_text">
        {resultTexts[last.result]} <bdi className="file">{last.name}</bdi>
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
  sent: "Sent, and it arrived complete:",
  arrived_anyway: "You cancelled, but it had already arrived:",
  refused: "They refused:",
  withdrawn: "They took back:",
  you_stopped: "You cancelled:",
  they_stopped: "They cancelled:",
  interrupted: "The connection dropped, so this did not arrive:",
  damaged: "It arrived damaged and was thrown away:",
  read_failed: "This could not be read on the sender’s device:",
  empty: "This file is empty:",
  too_big: "Over the limit of 50 MB:",
  too_many: "Too many offers. Wait a minute, then try again:",
  no_memory: "This device has too little free memory for:",
};

/** Stays on the page while hidden, because a phone may reconnect while its file chooser is open. */
function Picker({ hidden, onPick }: { hidden: boolean; onPick: (file: File) => void }) {
  const input = useRef<HTMLInputElement>(null);
  const [problem, setProblem] = useState("");
  const pick = (files: FileList | null) => {
    const [file] = files ?? [];
    setProblem(files !== null && files.length > 1 ? "One file at a time, please." : "");
    if (file !== undefined && files?.length === 1) onPick(file);
  };
  const drop = (event: DragEvent) => {
    event.preventDefault();
    pick(event.dataTransfer.files);
  };
  return (
    <div className="drop" hidden={hidden} onDrop={drop} onDragOver={(event) => event.preventDefault()}>
      <label htmlFor="file">Send a file, up to 50 MB</label>
      <input
        id="file"
        ref={input}
        type="file"
        data-testid="file__pick_input"
        onChange={(event) => {
          pick(event.target.files);
          // Clearing it lets the same file be chosen twice.
          if (input.current !== null) input.current.value = "";
        }}
      />
      {problem !== "" && (
        <p className="warn" role="alert">
          {problem}
        </p>
      )}
    </div>
  );
}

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

import { useEffect, useState } from "react";
import { wakingAdvice, wakingLine } from "./waiting";

/** A short string that keeps being plucked, next to what we are waiting for. */
export function Loader({ text, testId }: { text: string; testId: string }) {
  return (
    <p className="loader" role="status" data-testid={testId}>
      <PluckedString />
      {text}
    </p>
  );
}

/** Waiting for the server; when it is slow, a changing line, the time so far and what to do. */
export function ServerLoader({ slow }: { slow: boolean }) {
  const seconds = useSeconds();
  const [slowFrom, setSlowFrom] = useState(0);
  useEffect(() => {
    if (slow) setSlowFrom(seconds);
    // Only the moment it became slow counts, so every line gets its full time.
  }, [slow]);
  if (!slow) return <Loader text="Setting things up…" testId="connecting__status_text" />;
  const line = wakingLine(Math.max(0, seconds - slowFrom));
  return (
    <>
      {/* Hidden from screen readers, which would read out every change; the advice below is enough. */}
      <p className="loader" aria-hidden="true">
        <PluckedString />
        <span key={line} className="loaderLine" data-testid="connecting__waking_text">
          {line}
        </span>
        <span className="time quiet" data-testid="connecting__elapsed_text">
          {Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, "0")}
        </span>
      </p>
      <p role="status" data-testid="connecting__status_text">
        {wakingAdvice(seconds)}
      </p>
    </>
  );
}

/** Whole seconds since this appeared, right again after a phone paused the page. */
function useSeconds(): number {
  const [start] = useState(() => Date.now());
  const [now, setNow] = useState(start);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1_000);
    return () => clearInterval(timer);
  }, []);
  return Math.max(0, Math.floor((now - start) / 1_000));
}

function PluckedString() {
  return (
    <svg className="pluck" viewBox="0 0 56 24" aria-hidden="true">
      <path d="M5 12 Q28 -6 51 12" />
      <circle cx="5" cy="12" r="4" />
      <circle cx="51" cy="12" r="4" />
    </svg>
  );
}

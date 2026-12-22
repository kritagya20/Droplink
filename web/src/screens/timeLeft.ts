/** A moment in a transfer, used to work out its speed. */
export interface Sample {
  at: number;
  bytes: number;
}

const ENOUGH_MS = 2_000;
const WINDOW_MS = 8_000;

/** Keeps only recent samples, so the estimate follows changes in speed. */
export function addSample(samples: readonly Sample[], next: Sample): Sample[] {
  return [...samples.filter((s) => next.at - s.at <= WINDOW_MS), next];
}

/** Says roughly how long is left, or "" when it is too early to tell or nearly done. */
export function timeLeft(samples: readonly Sample[], size: number): string {
  const first = samples[0];
  const last = samples[samples.length - 1];
  if (first === undefined || last === undefined || last.at - first.at < ENOUGH_MS || last.bytes <= first.bytes) return "";
  const seconds = ((size - last.bytes) * (last.at - first.at)) / (last.bytes - first.bytes) / 1000;
  if (seconds < 5) return "";
  // Rounded up on purpose: finishing early feels better than finishing late.
  if (seconds <= 50) return `about ${Math.ceil(seconds / 10) * 10} seconds left`;
  const minutes = Math.ceil(seconds / 60);
  return minutes === 1 ? "about a minute left" : `about ${minutes} minutes left`;
}

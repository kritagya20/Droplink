/** Seconds each line stays, long enough to read it. */
const LINE_SECONDS = 5;
/** After this long, waking up is no longer a good explanation. */
export const LONG_SECONDS = 70;

const lines = [
  "Waking our server…",
  "It was fast asleep…",
  "Looking for string…",
  "Rinsing two cans…",
  "Tying the knots…",
  "Giving it a tug…",
];

/** The small line that changes while the server wakes up; it shows that the page is alive. */
export function wakingLine(seconds: number): string {
  if (seconds >= LONG_SECONDS) return "Still trying…";
  return lines[Math.floor(seconds / LINE_SECONDS) % lines.length] ?? "";
}

/** What is going on and what to do, in words that change only when the advice does. */
export function wakingAdvice(seconds: number): string {
  if (seconds >= LONG_SECONDS) {
    return "This is taking longer than usual. Check your internet connection, or cancel and try again in a minute.";
  }
  return "Our server goes to sleep when nobody uses it. Waking it can take a minute. Keep this page open.";
}

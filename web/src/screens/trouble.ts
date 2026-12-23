export interface TroubleText {
  title: string;
  text: string;
  /** What the page itself does next. */
  next: string;
}

/** How far the quiet check of the server is. */
export type Check = "checking" | "gaveUp" | "back";

/** Reasons where our service is the problem, not the invitation or the other person. */
export const isTrouble = (reason: string) => reason === "unreachable" || reason === "server_full" || reason === "new_rooms_off";

/** What to tell a person when Droplink itself does not work. */
export function troubleText(reason: string, online: boolean, check: Check): TroubleText {
  if (reason === "server_full") {
    return {
      title: "It is busy right now",
      text: "Many people are connecting at the moment, and every spot is taken.",
      next: "Spots open up all the time. Try again in a few minutes.",
    };
  }
  if (reason === "new_rooms_off") {
    return {
      title: "Closed for a moment",
      text: "We have paused new connections while we look after something.",
      next: "Please come back in a little while.",
    };
  }
  if (!online) {
    return {
      title: "You are offline",
      text: "This device has no internet connection right now. Check your Wi-Fi or mobile data.",
      next: "This page notices by itself when you are back online.",
    };
  }
  if (check === "back") {
    return { title: "We are back", text: "Sorry for the wait. Our server answers again.", next: "Press the button to carry on where you were." };
  }
  return {
    title: "Something is wrong on our side",
    text: "We cannot reach the server that connects two devices, so Droplink does not work right now. Sorry about that.",
    next:
      check === "checking"
        ? "Please come back in a few minutes, or leave this page open: it checks every 30 seconds and tells you when we are back."
        : "Please come back later. This page has stopped checking.",
  };
}

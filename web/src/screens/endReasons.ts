/** What to tell a person when a session ends, by reason: what happened, then what to do. */
const texts: Record<string, { title: string; text: string }> = {
  key_mismatch: {
    title: "Stop: someone may be in between",
    text: "The other device could not prove that it has your link, so we cut the connection. No file was sent. Start over with a new link, and send it another way this time.",
  },
  bad_message: {
    title: "We cut the connection to be safe",
    text: "The other device sent something it should not. Unfinished files were thrown away. If you know the person, ask them to reload their page, then start over.",
  },
  denied: { title: "They did not let you in", text: "Maybe the number did not match. Check with them, then try again." },
  peer_left: { title: "They hung up", text: "The other person disconnected or closed their page. Start over to connect again." },
  request_expired: { title: "No answer", text: "They did not answer within a minute. Let them know that you are trying, then ask again." },
  room_expired: { title: "Time is up", text: "An unused invitation lasts 10 minutes, and a connection 30. Start over to get a new one." },
  room_over: { title: "The string dropped", text: "We lost this connection and cannot get it back. Start over with a new invitation." },
  room_closed: { title: "Invitation closed", text: "You turned three people away, so we closed it in case someone was guessing. Start over to get a new one." },
  room_not_found: { title: "That invitation does not work", text: "It may be mistyped, already used, or older than 10 minutes. Ask them for a new one." },
  room_busy: { title: "Someone else is at the door", text: "Another device is waiting to be let in there. Check with them, then try again in a minute." },
  invalid_code: { title: "That is not a code", text: "Codes have 8 letters and numbers, like ABCD-1234." },
  too_many_joins: { title: "Too many tries", text: "Take a break for a minute, then try again." },
  too_many_new_rooms: { title: "Too many invitations", text: "Your network started a lot of them. Wait ten minutes, then try again." },
  new_rooms_off: { title: "Closed for now", text: "We have paused new connections. Please try again later." },
  server_full: { title: "It is busy right now", text: "Every spot is taken. Try again in a few minutes." },
  unreachable: { title: "We cannot reach our server", text: "Check your internet connection, then try again." },
  wrong_version: { title: "This page is out of date", text: "Reload it, then try again." },
};

const unknown = { title: "Something went wrong", text: "That is on us. We closed the connection to be safe. Reload the page, then try again." };

/** Finds the text for a reason, with a safe answer for unknown ones. */
export function endText(reason: string): { title: string; text: string } {
  return Object.hasOwn(texts, reason) ? (texts[reason] ?? unknown) : unknown;
}

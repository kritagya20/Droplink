/** What to tell a person when a session ends, by reason. */
const texts: Record<string, { title: string; text: string }> = {
  key_mismatch: {
    title: "Stopped: the keys do not match",
    text: "The other device could not prove it has your link, so someone may be in between. Nothing was sent. Start again with a new link, and share it another way.",
  },
  bad_message: {
    title: "Stopped to be safe",
    text: "The other device sent something it should not. The connection was closed, and unfinished files were thrown away.",
  },
  denied: { title: "Not let in", text: "The other person refused the request." },
  peer_left: { title: "The other device left", text: "The room is closed. Start again to connect once more." },
  request_expired: { title: "No answer", text: "The other person did not answer within a minute. You can ask again." },
  room_expired: { title: "Time is up", text: "Rooms close after a while. Start again to get a new one." },
  room_over: { title: "This room is gone", text: "It ran out of time, the server restarted, or the other device disconnected. Start again to get a new one." },
  room_closed: { title: "Room closed", text: "Three requests were refused, so the room closed. Start again to get a new code." },
  room_not_found: { title: "No such room", text: "The code is wrong, was already used, or has run out. Ask for a new one." },
  room_busy: { title: "Someone else is asking", text: "Another device is waiting to be let in. Try again in a minute." },
  invalid_code: { title: "That is not a code", text: "Codes have 8 letters and numbers." },
  too_many_joins: { title: "Too many tries", text: "Wait a minute, then try again." },
  too_many_new_rooms: { title: "Too many new rooms", text: "Wait ten minutes, then try again." },
  new_rooms_off: { title: "Paused", text: "New rooms are switched off for now. Try again later." },
  server_full: { title: "The server is full", text: "Try again in a few minutes." },
  unreachable: { title: "Cannot reach the server", text: "Check your internet connection, then try again." },
  wrong_version: { title: "This page is out of date", text: "Reload the page, then try again." },
};

const unknown = { title: "Something went wrong", text: "The connection was closed to be safe. Reload the page, then try again." };

/** Finds the text for a reason, with a safe answer for unknown ones. */
export function endText(reason: string): { title: string; text: string } {
  return Object.hasOwn(texts, reason) ? (texts[reason] ?? unknown) : unknown;
}

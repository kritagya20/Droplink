import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { checkServer } from "./connection/serverCheck";
import { openBrowserSocket } from "./connection/serverLink";
import { websocketUrl } from "./connection/serverUrl";
import { Session } from "./connection/session";
import { App } from "./screens/App";
import "./screens/styles.css";
import { savedTheme, showTheme } from "./screens/theme";
import { PeerLink } from "./webrtc/peerLink";

const root = document.getElementById("root");
if (root === null) {
  throw new Error("index.html is missing the #root element");
}

/** Reads the part after the # once, then clears it so the secret is not left on screen or in history. */
function takeHash(): string {
  const { hash, pathname } = window.location;
  if (hash !== "") window.history.replaceState(null, "", pathname);
  return hash;
}
const firstHash = takeHash();
showTheme(savedTheme());

const socketUrl = websocketUrl(import.meta.env.VITE_SERVER_URL);
const openSocket = () => openBrowserSocket(socketUrl);
const check = () => checkServer(openSocket);
const session = new Session({
  pageUrl: window.location.origin + "/",
  openSocket,
  createPeer: (options) => new PeerLink(options),
  pageVisible: () => document.visibilityState === "visible",
});

createRoot(root).render(
  <StrictMode>
    <App session={session} firstHash={firstHash} takeHash={takeHash} checkServer={check} />
  </StrictMode>,
);

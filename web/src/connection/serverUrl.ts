// Plain TypeScript (no React) so it can be tested without a screen.

/**
 * Turns the public server address (VITE_SERVER_URL) into the WebSocket
 * address of its /ws route.
 *
 * https → wss and http → ws. Any other scheme, a path, a query, a fragment or
 * a username is refused, so a typo in the setting fails loudly instead of
 * connecting somewhere unexpected.
 */
export function websocketUrl(serverUrl: string | undefined): string {
  if (serverUrl === undefined || serverUrl.trim() === "") {
    throw new Error("VITE_SERVER_URL is not set");
  }

  let url: URL;
  try {
    url = new URL(serverUrl.trim());
  } catch {
    throw new Error("VITE_SERVER_URL is not a valid address");
  }

  if (url.protocol !== "https:" && url.protocol !== "http:") {
    throw new Error("VITE_SERVER_URL must start with https:// or http://");
  }
  if (url.pathname !== "/" || url.search !== "" || url.hash !== "" || url.username !== "" || url.password !== "") {
    throw new Error("VITE_SERVER_URL must be only scheme and host, like https://example.com");
  }

  const scheme = url.protocol === "https:" ? "wss:" : "ws:";
  return `${scheme}//${url.host}/ws`;
}

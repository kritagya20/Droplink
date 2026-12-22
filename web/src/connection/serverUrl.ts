/** Checks VITE_SERVER_URL, and refuses anything but scheme and host. */
export function parseServerUrl(serverUrl: string | undefined): URL {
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

  return url;
}

/** Turns VITE_SERVER_URL into the /ws address. */
export function websocketUrl(serverUrl: string | undefined): string {
  const url = parseServerUrl(serverUrl);
  const scheme = url.protocol === "https:" ? "wss:" : "ws:";
  return `${scheme}//${url.host}/ws`;
}

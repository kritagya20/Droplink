export type Theme = "auto" | "light" | "dark";

const KEY = "droplink-theme";

/** Reads the chosen theme; auto follows the device. */
export function savedTheme(): Theme {
  try {
    const saved = localStorage.getItem(KEY);
    return saved === "light" || saved === "dark" ? saved : "auto";
  } catch {
    // Storage can be blocked; the page then follows the device.
    return "auto";
  }
}

const barColours = { light: "#ffcb2e", dark: "#1b212b" };

/** Shows a theme now; CSS does the rest through color-scheme. */
export function showTheme(theme: Theme): void {
  document.documentElement.dataset["theme"] = theme;
  // Phones colour the bar around the page; it should follow the choice too.
  for (const meta of document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]')) {
    const own = meta.media.includes("dark") ? "dark" : "light";
    meta.content = barColours[theme === "auto" ? own : theme];
  }
}

/** Picks the other theme. When that is what the device uses anyway, the page follows the device again. */
export function themeAfterPress(dark: boolean, deviceDark: boolean): Theme {
  if (!dark === deviceDark) return "auto";
  return dark ? "light" : "dark";
}

/** Shows a theme and remembers it for the next visit. */
export function chooseTheme(theme: Theme): void {
  showTheme(theme);
  try {
    if (theme === "auto") localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, theme);
  } catch {
    // It still works until the page closes.
  }
}

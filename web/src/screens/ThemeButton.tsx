import { useEffect, useState } from "react";
import { chooseTheme, savedTheme, themeAfterPress } from "./theme";

/** One button for light and dark: the sun turns into a moon and back. */
export function ThemeButton() {
  const [theme, setTheme] = useState(savedTheme);
  const deviceDark = useDeviceDark();
  const dark = theme === "auto" ? deviceDark : theme === "dark";
  return (
    <button
      type="button"
      role="switch"
      aria-checked={dark}
      aria-label="Dark theme"
      title={dark ? "Switch to light" : "Switch to dark"}
      className={dark ? "themeButton moon" : "themeButton"}
      data-testid="header__theme_btn"
      onClick={() => {
        const next = themeAfterPress(dark, deviceDark);
        setTheme(next);
        chooseTheme(next);
      }}
    >
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <mask id="moon-bite">
          <rect width="24" height="24" fill="#fff" />
          <circle className="bite" cx="16" cy="8" r="7.5" fill="#000" />
        </mask>
        <g mask="url(#moon-bite)">
          <circle className="disc" cx="12" cy="12" r="9" />
        </g>
        <path
          className="rays"
          d="M12 1.5 V4 M12 20 V22.5 M1.5 12 H4 M20 12 H22.5 M4.6 4.6 L6.3 6.3 M17.7 17.7 L19.4 19.4 M4.6 19.4 L6.3 17.7 M17.7 6.3 L19.4 4.6"
        />
      </svg>
    </button>
  );
}

/** Whether the device is dark now; it can change while the page is open. */
function useDeviceDark(): boolean {
  const [dark, setDark] = useState(() => window.matchMedia("(prefers-color-scheme: dark)").matches);
  useEffect(() => {
    const query = window.matchMedia("(prefers-color-scheme: dark)");
    const update = () => setDark(query.matches);
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);
  return dark;
}

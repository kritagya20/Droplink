import { useState } from "react";
import { links } from "./links";
import { chooseTheme, savedTheme, type Theme } from "./theme";

const themes: { value: Theme; label: string }[] = [
  { value: "auto", label: "Auto" },
  { value: "light", label: "Light" },
  { value: "dark", label: "Dark" },
];

/** The end of every page: project links and the theme. */
export function Footer({ onQuestions }: { onQuestions: () => void }) {
  const [theme, setTheme] = useState(savedTheme);
  return (
    <footer className="footer">
      <div className="wrap">
        <ul>
          <li>
            <button type="button" className="link" data-testid="footer__questions_btn" onClick={onQuestions}>
              Questions and privacy
            </button>
          </li>
          <li>
            <Outside href={links.code}>Source code</Outside>
          </li>
          <li>
            <Outside href={links.problems}>Report a problem</Outside>
          </li>
        </ul>
        <fieldset className="themes">
          <legend>Theme</legend>
          {themes.map(({ value, label }) => (
            <label key={value}>
              <input
                type="radio"
                name="theme"
                value={value}
                checked={theme === value}
                data-testid={`footer__${value}Theme_input`}
                onChange={() => {
                  setTheme(value);
                  chooseTheme(value);
                }}
              />
              <span>{label}</span>
            </label>
          ))}
        </fieldset>
      </div>
    </footer>
  );
}

/** A link to another site; it opens beside this page, because leaving would drop the string. */
export function Outside({ href, children }: { href: string; children: string }) {
  return (
    <a href={href} target="_blank" rel="noopener noreferrer">
      {children}
      <span className="hidden"> (opens in a new tab)</span>
    </a>
  );
}

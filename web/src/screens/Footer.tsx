import { links } from "./links";

/** The end of every page: the project links. */
export function Footer({ onQuestions }: { onQuestions: () => void }) {
  return (
    <footer className="footer" data-testid="footer__container_section">
      <div className="wrap">
        <ul>
          <li>
            <button type="button" className="link" data-testid="footer__questions_btn" onClick={onQuestions}>
              Questions and privacy
            </button>
          </li>
          <li>
            <Outside href={links.code} testId="footer__code_link">
              Source code
            </Outside>
          </li>
          <li>
            <Outside href={links.problems} testId="footer__problems_link">
              Report a problem
            </Outside>
          </li>
        </ul>
      </div>
    </footer>
  );
}

/** A link to another site; it opens beside this page, because leaving would drop the string. */
export function Outside({ href, testId, children }: { href: string; testId: string; children: string }) {
  return (
    <a href={href} target="_blank" rel="noopener noreferrer" data-testid={testId}>
      {children}
      <span className="hidden"> (opens in a new tab)</span>
    </a>
  );
}

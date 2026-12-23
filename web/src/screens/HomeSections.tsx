import { Outside } from "./Footer";
import { links } from "./links";
import { Questions } from "./Questions";

/** Below the first screen: what happens to a file, questions, and who made this. */
export function HomeSections() {
  return (
    <>
      <section id="how" className="section" aria-labelledby="how-title" data-testid="how__container_section">
        <div className="wrap">
          <h2 id="how-title" data-testid="how__title_heading">
            No stop on the way
          </h2>
          <div className="paths">
            <figure>
              <UsualPath />
              <figcaption>
                <strong>Most file sites</strong> take your file, keep a copy on their server, and give the other person a link to
                that copy.
              </figcaption>
            </figure>
            <figure>
              <OurPath />
              <figcaption>
                <strong>Droplink</strong> connects the two devices and lets go. The file crosses once, and no copy stays behind.
              </figcaption>
            </figure>
          </div>
          <ol className="steps">
            <li data-testid="how__step_card">
              <h3 data-testid="how__step_heading">Choose a file</h3>
              <p>Nothing leaves your device yet.</p>
            </li>
            <li data-testid="how__step_card">
              <h3 data-testid="how__step_heading">Bring them here</h3>
              <p>Send a link, show a QR code, or read out a short code. You both see the same number, so you know it is them.</p>
            </li>
            <li data-testid="how__step_card">
              <h3 data-testid="how__step_heading">They say yes</h3>
              <p>They see the name, type and size first. The file moves only after they accept it.</p>
            </li>
          </ol>
        </div>
      </section>
      <section id="questions" className="section tinted" aria-labelledby="questions-title" data-testid="questions__container_section">
        <div className="wrap">
          <h2 id="questions-title" data-testid="questions__title_heading">
            Good questions
          </h2>
          <Questions name="questions" level="h3" />
        </div>
      </section>
      <section id="maker" className="credit" aria-labelledby="maker-title" data-testid="maker__container_section">
        <div className="wrap maker">
          <MakerCan />
          <div>
            <h2 id="maker-title" data-testid="maker__title_heading">
              Made by Kritagya Singh Chouhan
            </h2>
            <p className="role">Software Engineer, backend systems and reliability. India.</p>
            <ul className="makerLinks">
              <li>
                <Outside href={links.portfolio} testId="maker__portfolio_link">
                  Portfolio
                </Outside>
              </li>
              <li>
                <Outside href={links.github} testId="maker__github_link">
                  GitHub
                </Outside>
              </li>
              <li>
                <Outside href={links.linkedin} testId="maker__linkedin_link">
                  LinkedIn
                </Outside>
              </li>
            </ul>
          </div>
        </div>
      </section>
    </>
  );
}

function UsualPath() {
  return (
    <svg className="path" viewBox="0 0 360 130" aria-hidden="true">
      <path className="string" d="M64 92 C100 92 100 44 142 44 M218 44 C260 44 260 92 296 92" />
      <Device x={34} />
      <Device x={326} />
      <rect className="server" x="142" y="14" width="76" height="60" rx="4" />
      <path className="server" d="M142 34 H218 M142 54 H218" />
      <Sheet x={180} y={58} />
      <text x="180" y="120" textAnchor="middle">
        a copy stays here
      </text>
    </svg>
  );
}

function OurPath() {
  return (
    <svg className="path" viewBox="0 0 360 130" aria-hidden="true">
      <path className="string" d="M64 92 H296" />
      <Device x={34} />
      <Device x={326} />
      <Sheet x={180} y={92} />
    </svg>
  );
}

function Device({ x }: { x: number }) {
  return (
    <g transform={`translate(${x} 92)`}>
      <rect className="device" x="-30" y="-24" width="60" height="42" rx="4" />
      <path className="device" d="M-12 26 H12" />
    </g>
  );
}

function Sheet({ x, y }: { x: number; y: number }) {
  return <path className="page" transform={`translate(${x} ${y})`} d="M-12 -16 H5 L13 -8 V16 H-12 Z M5 -16 V-8 H13" />;
}

/** The maker's initials on a can, with a bit of loose string. */
function MakerCan() {
  return (
    <svg className="makerCan" viewBox="0 0 150 150" aria-hidden="true">
      <path className="string" d="M75 122 C75 150 130 150 126 118 S96 104 104 138" />
      <path className="tin" d="M30 26 V110 A45 14 0 0 0 120 110 V26 Z" />
      <path className="paper" d="M30 44 A45 14 0 0 0 120 44 V94 A45 14 0 0 1 30 94 Z" />
      <ellipse className="mouth" cx="75" cy="26" rx="45" ry="14" />
      <text x="75" y="93" textAnchor="middle">
        KC
      </text>
    </svg>
  );
}

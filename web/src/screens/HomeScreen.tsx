import { useRef, useState, type FormEvent } from "react";
import { parseTyped, type Invite } from "../connection/invite";
import { FileButton } from "./pickFile";
import { View } from "./View";

interface Props {
  /** Set when the page was opened from a link or QR code. */
  invite: Invite | null;
  damagedLink: boolean;
  problem: string;
  onFiles: (files: File[]) => void;
  onCreate: () => void;
  onJoin: (invite: Invite) => void;
  onForgetInvite: () => void;
}

/** First screen: hand over a file, get one, or answer an invitation. */
export function HomeScreen({ invite, damagedLink, problem, onFiles, onCreate, onJoin, onForgetInvite }: Props) {
  // Chat apps open links to build previews, so nothing happens until a person presses Join.
  if (invite !== null) {
    return (
      <View name="home" title="Someone wants to connect with you">
        <p className="lead">Join to get a file from them, or to send one. You decide about each file before it moves.</p>
        <button type="button" className="main" data-testid="home__joinInvite_btn" onClick={() => onJoin(invite)}>
          Join
        </button>
        <button type="button" data-testid="home__forgetInvite_btn" onClick={onForgetInvite}>
          Not now
        </button>
        <p className="quiet">
          Only join if you know who sent this. The two devices will see each other’s internet address. Invitation{" "}
          <span data-testid="home__inviteCode_text">{showCode(invite.code)}</span>.
        </p>
      </View>
    );
  }
  return (
    <div className="wrap tasks">
      <View name="home" title="Hand someone a file">
        <p className="lead">Straight from your device to theirs. No account, and nothing is uploaded.</p>
        {damagedLink && (
          <p className="warn" role="alert" data-testid="home__damagedLink_text">
            That link is missing its last part. Ask for it again, and copy all of it.
          </p>
        )}
        <FileButton label="Choose a file" onFiles={onFiles} />
        <p className="quiet dropHint">or drop it anywhere on this page. Up to 50 MB.</p>
        {problem !== "" && (
          <p className="warn" role="alert" data-testid="home__problem_text">
            {problem}
          </p>
        )}
      </View>
      <section className="ticket" aria-labelledby="get-title" data-testid="home__getFile_section">
        <h2 id="get-title" data-testid="home__getFile_heading">
          Getting a file?
        </h2>
        <TypedCode onJoin={onJoin} />
        <p>
          No code yet?{" "}
          <button type="button" className="link" data-testid="home__create_btn" onClick={onCreate}>
            Invite them instead
          </button>
        </p>
        <p className="quiet">When you connect, both devices see each other’s internet address.</p>
      </section>
    </div>
  );
}

function TypedCode({ onJoin }: { onJoin: (invite: Invite) => void }) {
  const [typed, setTyped] = useState("");
  const [wrong, setWrong] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const invite = parseTyped(typed);
    if (invite !== null) return onJoin(invite);
    setWrong(true);
    input.current?.focus();
  };
  return (
    <form onSubmit={submit} noValidate data-testid="home__code_form">
      <label htmlFor="code">Type the code from their screen, or paste their link</label>
      <div className="row">
        <input
          ref={input}
          id="code"
          data-testid="home__code_input"
          value={typed}
          onChange={(event) => {
            setTyped(event.target.value);
            setWrong(false);
          }}
          placeholder="ABCD-1234"
          autoComplete="off"
          autoCapitalize="characters"
          spellCheck={false}
          aria-invalid={wrong}
          aria-describedby={wrong ? "code-error" : undefined}
        />
        <button type="submit" data-testid="home__join_btn">
          Join
        </button>
      </div>
      {wrong && (
        <p id="code-error" className="warn withIcon" role="alert" data-testid="home__codeError_text">
          <svg viewBox="0 0 16 16" aria-hidden="true">
            <circle cx="8" cy="8" r="7" />
            <path d="M8 4 V9 M8 11.5 V12" />
          </svg>
          That does not look right. A code has 8 letters and numbers, like ABCD-1234.
        </p>
      )}
    </form>
  );
}

/** Splits a code in two halves, so it is easier to read aloud. */
export function showCode(code: string): string {
  return `${code.slice(0, 4)}-${code.slice(4)}`;
}

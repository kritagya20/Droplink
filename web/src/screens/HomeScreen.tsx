import { useState, type FormEvent } from "react";
import { parseTyped, type Invite } from "../connection/invite";

interface Props {
  /** Set when the page was opened from a link or QR code. */
  invite: Invite | null;
  onCreate: () => void;
  onJoin: (invite: Invite) => void;
  onForgetInvite: () => void;
}

/** First screen: start a room, or join one. */
export function HomeScreen({ invite, onCreate, onJoin, onForgetInvite }: Props) {
  // Chat apps open links to build previews, so nothing happens until a person presses Join.
  if (invite !== null) {
    return (
      <section>
        <h2>Join this device?</h2>
        <p>You opened an invitation. The other person will be asked to let you in.</p>
        <p className="code small">{showCode(invite.code)}</p>
        <button type="button" className="main" data-testid="home__joinInvite_btn" onClick={() => onJoin(invite)}>
          Join
        </button>
        <button type="button" data-testid="home__forgetInvite_btn" onClick={onForgetInvite}>
          Not now
        </button>
        <AddressNote />
      </section>
    );
  }
  return (
    <>
      <section>
        <h2>Connect two devices</h2>
        <p>Start here, then open the link, scan the QR code or type the code on the other device.</p>
        <button type="button" className="main" data-testid="home__create_btn" onClick={onCreate}>
          Start
        </button>
      </section>
      <TypedCode onJoin={onJoin} />
      <AddressNote />
    </>
  );
}

function TypedCode({ onJoin }: { onJoin: (invite: Invite) => void }) {
  const [typed, setTyped] = useState("");
  const [wrong, setWrong] = useState(false);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const invite = parseTyped(typed);
    if (invite === null) setWrong(true);
    else onJoin(invite);
  };
  return (
    <section>
      <h2>Have a code?</h2>
      <form onSubmit={submit} noValidate>
        <label htmlFor="code">Code from the other device</label>
        <input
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
        {wrong && (
          <p id="code-error" className="warn" role="alert">
            A code has 8 letters and numbers.
          </p>
        )}
        <button type="submit" data-testid="home__join_btn">
          Join
        </button>
      </form>
    </section>
  );
}

function AddressNote() {
  return <p className="note">Connecting directly lets each device see the other’s internet address.</p>;
}

/** Splits a code in two halves, so it is easier to read aloud. */
export function showCode(code: string): string {
  return `${code.slice(0, 4)}-${code.slice(4)}`;
}

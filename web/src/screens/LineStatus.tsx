import { useRef } from "react";
import { Dialog } from "./Dialog";

/** Says under the string whether the line was checked, and explains it on request. */
export function LineStatus({ verified }: { verified: boolean }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const title = verified ? "Only you two on this line" : "Line not checked";
  return (
    <>
      <button
        type="button"
        className="lineStatus"
        data-testid="paired__lineStatus_btn"
        aria-haspopup="dialog"
        onClick={() => dialog.current?.showModal()}
      >
        {title}
        <svg viewBox="0 0 16 16" aria-hidden="true">
          <path d="M6 3 L11 8 L6 13" />
        </svg>
      </button>
      <Dialog dialog={dialog} name="line" title={title}>
        {verified ? (
          <p data-testid="line__explanation_text">
            Your link or QR code carried a secret that our server never sees. Both devices used it to prove that they are
            talking straight to each other, with nobody in between.
          </p>
        ) : (
          <p data-testid="line__explanation_text">
            A typed code is too short to carry the secret that our check needs. The connection is encrypted, but we cannot
            prove that nobody slipped in between. For private files, start again with the link or QR code.
          </p>
        )}
        <p>
          <strong>This is about the line, not the file.</strong> We cannot tell if a file is safe, so open it only if you
          trust the sender.
        </p>
      </Dialog>
    </>
  );
}

import type { ReactNode, RefObject } from "react";

interface Props {
  dialog: RefObject<HTMLDialogElement | null>;
  /** Also the start of the test IDs. */
  name: string;
  title: string;
  children: ReactNode;
}

/** A window over the page; it closes with its button, the Escape key or a tap outside. */
export function Dialog({ dialog, name, title, children }: Props) {
  const close = () => dialog.current?.close();
  return (
    <dialog
      ref={dialog}
      data-testid={`${name}__window_modal`}
      aria-labelledby={`${name}-title`}
      // The content fills the window, so a click on the dialog itself is a click outside.
      onClick={(event) => event.target === event.currentTarget && close()}
    >
      <div className="dialogBody">
        <button type="button" className="close" aria-label="Close" data-testid={`${name}__close_btn`} onClick={close}>
          <svg viewBox="0 0 16 16" aria-hidden="true">
            <path d="M3 3 L13 13 M13 3 L3 13" />
          </svg>
        </button>
        <h2 id={`${name}-title`} data-testid={`${name}__title_heading`}>
          {title}
        </h2>
        {children}
      </div>
    </dialog>
  );
}

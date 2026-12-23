import { useRef } from "react";
import { Dialog } from "./Dialog";

interface Props {
  /** What would be lost, or null when leaving costs nothing. */
  loss: string | null;
  onLeave: () => void;
}

/** Disconnects at once, and asks first only when something would be lost. */
export function LeaveButton({ loss, onLeave }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  return (
    <>
      <button
        type="button"
        className="leave"
        data-testid="paired__leave_btn"
        onClick={() => (loss === null ? onLeave() : dialog.current?.showModal())}
      >
        Disconnect
      </button>
      <Dialog dialog={dialog} name="leave" title="Disconnect now?">
        <p data-testid="leave__loss_text">{loss ?? "Nothing will be lost. You can connect again with a new invitation."}</p>
        <button type="button" className="main" data-testid="leave__stay_btn" onClick={() => dialog.current?.close()}>
          Stay connected
        </button>
        <button type="button" data-testid="leave__confirm_btn" onClick={onLeave}>
          Disconnect
        </button>
      </Dialog>
    </>
  );
}

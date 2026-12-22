import { useRef } from "react";

/** Plain answers about where files go and who sees what. */
export function HowItWorks() {
  const dialog = useRef<HTMLDialogElement>(null);
  return (
    <>
      <button type="button" className="link" data-testid="how__open_btn" onClick={() => dialog.current?.showModal()}>
        How it works, and what we can see
      </button>
      <dialog ref={dialog} aria-labelledby="how-title">
        <h2 id="how-title">Think of two cans and a string</h2>
        <p>
          Your file goes along the string, from your device to theirs. It is not uploaded first, so there is nothing online
          to find later. It also means both of you have to hold on: if either page closes, the string drops.
        </p>
        <h3>What can Droplink see?</h3>
        <p>
          Our server introduces the two devices. It sees their internet addresses and that they connected. It never gets
          your file, its name or its size. Cloudflare delivers this page and helps the devices find each other, so it sees
          the addresses too.
        </p>
        <h3>What can the other person see?</h3>
        <p>Your internet address, because the two devices talk directly. It can hint at your rough location.</p>
        <h3>What does “checked” mean?</h3>
        <p>
          The link and the QR code carry a secret that never reaches our server. Both devices use it to make sure that nobody
          has slipped in between, not even us. A typed code is too short to carry it.
        </p>
        <h3>Is the file safe to open?</h3>
        <p>We cannot look inside it, so we cannot tell. Accept files only from people you know, and only if you expect them.</p>
        <button type="button" className="main" data-testid="how__close_btn" onClick={() => dialog.current?.close()}>
          Got it
        </button>
      </dialog>
    </>
  );
}

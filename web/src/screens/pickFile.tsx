import { useEffect, useRef, useState } from "react";
import { MAX_FILE_BYTES } from "../protocol/peer";
import { sizeText } from "./sizeText";

/** Finds why a choice cannot be sent, or "" when it can. */
export function problemWith(files: readonly { size: number }[]): string {
  const [file] = files;
  if (files.length > 1) return "One file at a time for now. To send several, zip them first.";
  if (file === undefined) return "";
  if (file.size === 0) return "That file is empty, or it is a folder. Zip a folder first, then send the zip.";
  if (file.size > MAX_FILE_BYTES) return `That one is ${sizeText(file.size)}. Droplink takes files up to 50 MB.`;
  return "";
}

interface ButtonProps {
  label: string;
  /** The main button of the step, or a quieter one. */
  main?: boolean;
  onFiles: (files: File[]) => void;
}

/** A normal file input that looks like our main button. */
export function FileButton({ label, main = true, onFiles }: ButtonProps) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <label className={main ? "button main pick" : "button pick"}>
      {label}
      <input
        ref={input}
        type="file"
        data-testid="file__pick_input"
        onChange={(event) => {
          const files = [...(event.target.files ?? [])];
          // Clearing it lets the same file be chosen twice.
          if (input.current !== null) input.current.value = "";
          if (files.length > 0) onFiles(files);
        }}
      />
    </label>
  );
}

/** Accepts a file dropped anywhere on the page, and reports while one is held over it. */
export function useDrop(onFiles: ((files: File[]) => void) | null): boolean {
  const [over, setOver] = useState(false);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const drag = (event: DragEvent) => {
      // Without this, the browser would open the dropped file instead of our page.
      event.preventDefault();
      if (!event.dataTransfer?.types.includes("Files")) return;
      event.dataTransfer.dropEffect = onFiles === null ? "none" : "copy";
      setOver(onFiles !== null);
      // Leaving the window sends no reliable event, but dragover repeats all the time.
      clearTimeout(timer);
      timer = setTimeout(() => setOver(false), 200);
    };
    const drop = (event: DragEvent) => {
      event.preventDefault();
      clearTimeout(timer);
      setOver(false);
      const files = [...(event.dataTransfer?.files ?? [])];
      if (files.length > 0) onFiles?.(files);
    };
    window.addEventListener("dragover", drag);
    window.addEventListener("drop", drop);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("dragover", drag);
      window.removeEventListener("drop", drop);
    };
  }, [onFiles]);
  return over;
}

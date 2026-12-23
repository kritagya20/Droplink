import { cleanName, extensionOf } from "../transfer/fileName";
import { fileType } from "../transfer/fileType";
import { sizeText } from "./sizeText";

/** A file's name, real type and size; it is information, not a button. */
export function FileCard({ name, size }: { name: string; size: number }) {
  const shown = cleanName(name);
  const extension = extensionOf(shown);
  const { label, warning } = fileType(extension);
  return (
    <div className="file" data-testid="file__details_card">
      <svg className={warning === null ? "sheet" : "sheet risky"} viewBox="0 0 44 54" aria-hidden="true">
        <path d="M3 3 H29 L41 15 V51 H3 Z" />
        <path d="M29 3 V15 H41" />
        <text x="22" y="37" textAnchor="middle">
          {extension.length > 0 && extension.length <= 4 ? extension.toUpperCase() : "?"}
        </text>
      </svg>
      <div>
        <p className="fileName">
          <bdi data-testid="file__name_text">{shown}</bdi>
        </p>
        <p className="quiet" data-testid="file__type_text">
          {label}
          {extension === "" ? ", no ending" : <>, ends in <strong>.{extension}</strong></>}, {sizeText(size)}
        </p>
      </div>
    </div>
  );
}

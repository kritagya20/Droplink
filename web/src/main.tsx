import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { ConnectionCheck } from "./screens/ConnectionCheck";

const root = document.getElementById("root");
if (root === null) {
  throw new Error("index.html is missing the #root element");
}

createRoot(root).render(
  <StrictMode>
    <ConnectionCheck />
  </StrictMode>,
);

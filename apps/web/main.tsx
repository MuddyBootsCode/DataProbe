import { createRoot } from "react-dom/client";
import { ProbeApp } from "../../packages/app/ProbeApp";
import { browserProvider } from "./provider";
import "../../packages/app/style.css";
async function start() {
  const provider =
    "__TAURI_INTERNALS__" in window
      ? (await import("../desktop/provider")).nativeProvider
      : browserProvider();
  createRoot(document.getElementById("root")!).render(
    <ProbeApp provider={provider} />,
  );
}
void start();

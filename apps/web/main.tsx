import { createRoot } from "react-dom/client";
import { ProbeApp } from "../../packages/explorer/Explorer";
import { browserProvider } from "./provider";
import "../../packages/explorer/style.css";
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

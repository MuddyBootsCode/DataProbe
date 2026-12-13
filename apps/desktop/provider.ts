import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { open, save } from "@tauri-apps/plugin-dialog";
import type { Provider } from "../../packages/app/types";
import { rpcError } from "../../packages/app/ErrorText";
export const nativeProvider: Provider = {
  mode: "Desktop",
  onLink(handler) {
    // Rust queues probe:// URLs (including the one that launched the app); drain on start and on each notice.
    const drain = () =>
      invoke<string[]>("take_links").then((urls) => urls.forEach(handler));
    void listen("probe-link", drain).then(drain);
  },
  rpc: <T>(request: Record<string, unknown>) =>
    invoke<T>("probe_rpc", { request }).catch((body) => {
      throw rpcError(body);
    }),
  readMapRange: (offset, length, revision) =>
    invoke<ArrayBuffer>("read_map_range", { offset, length, revision }),
  chooseMapFile: async () => {
    const path = await open({
      multiple: false,
      title: "Choose a map file",
      filters: [{ name: "PMTiles map", extensions: ["pmtiles"] }],
    });
    return typeof path === "string" ? path : null;
  },
  chooseSource: async () => {
    const path = await open({
      directory: true,
      multiple: false,
      title: "Open a Lance source inside the configured data root",
    });
    return typeof path === "string" ? path : null;
  },
  chooseRegistryDirectory: async (defaultPath) => {
    const path = await open({
      directory: true,
      multiple: false,
      defaultPath,
      title: "Choose the Bind registry directory",
    });
    return typeof path === "string" ? path : null;
  },
  readJsonFile: async () => {
    const path = await open({
      title: "Import project JSON",
      filters: [{ name: "JSON", extensions: ["json"] }],
    });
    return typeof path === "string"
      ? invoke<string>("read_project_json_file", { path })
      : null;
  },
  saveDocument: async (name, contents) => {
    const extension = name.split(".").pop() || "";
    if (!["html", "svg", "csv", "json"].includes(extension))
      throw new Error("Unsupported local document format");
    const path = await save({
      title: "Export local document",
      defaultPath: name.replace(/[\\/:*?"<>|]/g, "_"),
      filters: [{ name: extension.toUpperCase(), extensions: [extension] }],
    });
    if (!path) return false;
    await invoke("write_local_document", { path, contents });
    return true;
  },
  saveJsonFile: async (name, contents) => {
    const path = await save({
      title: "Export project JSON",
      defaultPath: `${name.replace(/[^a-zA-Z0-9._-]+/g, "-") || "project"}.json`,
      filters: [{ name: "JSON", extensions: ["json"] }],
    });
    if (!path) return false;
    await invoke("write_project_json_file", { path, contents });
    return true;
  },
};

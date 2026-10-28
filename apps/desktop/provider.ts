import { invoke } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";
import type { Provider } from "../../packages/explorer/types";
export const nativeProvider: Provider = {
  mode: "Desktop",
  rpc: <T>(request: Record<string, unknown>) =>
    invoke<T>("explorer_rpc", { request }),
  chooseSource: async () => {
    const path = await open({
      directory: true,
      multiple: false,
      title: "Open a Lance source inside the configured data root",
    });
    return typeof path === "string" ? path : null;
  },
};

import type { Provider } from "../../packages/explorer/types";
/** Same-origin requests use a per-process credential that never enters persisted UI state. */
export function browserProvider(): Provider {
  let credential: Promise<string> | undefined;
  return {
    mode: "Chrome",
    async rpc<T>(request: Record<string, unknown>): Promise<T> {
      credential ??= fetch("/api/session")
        .then(async (r) => {
          if (!r.ok)
            throw new Error(
              "The local graph service is unavailable. Run just start web.",
            );
          return ((await r.json()) as { token: string }).token;
        })
        .catch((error) => {
          credential = undefined;
          throw error;
        });
      const token = await credential;
      const response = await fetch("/api/rpc", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Explorer-Token": token,
        },
        body: JSON.stringify(request),
      });
      const value = await response.json();
      if (response.status === 403) credential = undefined;
      if (!response.ok) throw new Error(value.error ?? "Request failed");
      return value as T;
    },
  };
}

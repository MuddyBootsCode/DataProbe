/** Parsing and polling rules for Bind's "Open in Probe" links and same-machine Connect. */
export interface BindLink {
  installationId: string;
  projectId: string;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Accepts probe://link?installation=…&project=… and browser ?bindInstallation=…&bindProject=…. */
export function parseBindLink(url: string): BindLink | null {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  const params = parsed.searchParams;
  const [installationId, projectId] =
    parsed.protocol === "probe:"
      ? [params.get("installation"), params.get("project")]
      : [params.get("bindInstallation"), params.get("bindProject")];
  return installationId &&
    projectId &&
    UUID.test(installationId) &&
    UUID.test(projectId)
    ? { installationId, projectId }
    : null;
}

export type ConnectStatus = "pending" | "paired" | "denied" | "expired";

/** Keep polling only while Bind is waiting and the request has not passed its expiry. */
export function keepPolling(
  status: ConnectStatus,
  expiresAt: string | undefined,
  now = Date.now(),
): boolean {
  if (status !== "pending") return false;
  const deadline = expiresAt ? Date.parse(expiresAt) : NaN;
  return Number.isNaN(deadline) || now < deadline;
}

export function connectMessage(status: ConnectStatus): string {
  return {
    pending: "Waiting for approval in Bind…",
    paired:
      "Connected. DataProbe can now read this installation's publications.",
    denied: "Bind declined the request. You can choose Connect again.",
    expired:
      "The request expired before it was approved. Choose Connect again.",
  }[status];
}

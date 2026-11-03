import { useEffect, useState } from "react";
import type { Provider, Source } from "./types";
import { ErrorText } from "./ErrorText";

interface Installation {
  version: number;
  installationId: string;
  name: string;
  apiUrl: string | null;
  temporalUiUrl: string | null;
  dataRoot: string;
}
interface Discovered {
  installation: Installation;
  registryPath: string;
  online: boolean;
  paired: boolean;
  error: string | null;
}
interface Discovery {
  directory: string;
  defaultDirectory: string;
  installations: Discovered[];
  diagnostics: { path: string; error: string }[];
}

/** Discovery is explicit and refreshable, including when ETL was installed after this window opened. */
export function EtlConnections({
  provider,
  source,
  onAction,
}: {
  provider: Provider;
  source: Source | null;
  onAction: (op: string, args: Record<string, unknown>) => Promise<void>;
}) {
  const [discovery, setDiscovery] = useState<Discovery | null>(null),
    [selected, setSelected] = useState(""),
    [directory, setDirectory] = useState(""),
    [credential, setCredential] = useState(""),
    [projects, setProjects] = useState<any[]>([]),
    [busy, setBusy] = useState(false),
    [status, setStatus] = useState(""),
    [error, setError] = useState(""),
    [manual, setManual] = useState(false),
    [url, setUrl] = useState(""),
    [root, setRoot] = useState(""),
    [existing, setExisting] = useState(false);
  async function refresh() {
    const result = await provider.rpc<Discovery>({ op: "etl-discover" });
    setDiscovery(result);
    setDirectory(result.directory);
    setSelected((id) =>
      result.installations.some((v) => v.installation.installationId === id)
        ? id
        : result.installations.length === 1
          ? result.installations[0].installation.installationId
          : "",
    );
  }
  useEffect(() => {
    refresh().catch((e) => setError(String(e)));
  }, [provider]);
  async function act(fn: () => Promise<unknown>) {
    setBusy(true);
    setError("");
    setStatus("");
    try {
      await fn();
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  }
  async function saveDirectory(path: string | null) {
    await provider.rpc({ op: "etl-registry-directory", directory: path });
    setProjects([]);
    setCredential("");
    await refresh();
    setStatus(
      path === null
        ? "Using the default registry directory"
        : "Registry directory saved",
    );
  }
  const connection = discovery?.installations.find(
    (v) => v.installation.installationId === selected,
  );
  async function catalog() {
    setProjects(
      await provider.rpc<any[]>({
        op: "etl-projects",
        installationId: selected,
      }),
    );
    setStatus("Project catalog refreshed");
  }
  const link = source?.workspace.etlLink;
  return (
    <div className="etl-connections">
      <p className="muted">
        Choose the directory containing Bind installation registry files. The
        platform default is checked automatically. Standalone Lance sources work
        independently.
      </p>
      <label className="field-label">
        Registry directory
        <input
          value={directory}
          onChange={(event) => setDirectory(event.target.value)}
          placeholder={discovery?.defaultDirectory}
          spellCheck={false}
          disabled={busy}
        />
      </label>
      <p className="small muted">
        Default location:{" "}
        {discovery?.defaultDirectory || "Resolving platform directory…"}
      </p>
      <div className="dialog-actions">
        {provider.chooseRegistryDirectory && (
          <button
            disabled={busy}
            onClick={() =>
              act(async () => {
                const path = await provider.chooseRegistryDirectory!(
                  directory || discovery?.defaultDirectory,
                );
                if (path) await saveDirectory(path);
              })
            }
          >
            Choose registry directory…
          </button>
        )}
        <button
          disabled={busy || !directory.trim()}
          onClick={() => act(() => saveDirectory(directory))}
        >
          Use directory
        </button>
        <button disabled={busy} onClick={() => act(() => saveDirectory(null))}>
          Reset to default
        </button>
      </div>
      <div className="dialog-actions">
        <button disabled={busy} onClick={() => act(refresh)}>
          Discover / Refresh
        </button>
        <button
          disabled={busy || !provider.readJsonFile}
          onClick={() =>
            act(async () => {
              const text = await provider.readJsonFile?.();
              if (!text) return;
              const document = JSON.parse(text);
              if (document.format === "hdc-ingest-project") {
                const dataRoot = root || (await provider.chooseSource?.());
                if (!dataRoot)
                  throw new Error(
                    "Choose the managed ETL data directory before importing an offline publication",
                  );
                await onAction("etl-link", {
                  installationId: document.installationId,
                  manifest: document,
                  dataRoot,
                  ...(existing && source?.project
                    ? {
                        existingProjectId: source.project.id,
                        revision: source.workspace.revision,
                      }
                    : {}),
                });
              } else {
                await provider.rpc({
                  op: "etl-register",
                  installation: document,
                });
                await refresh();
                setSelected(document.installationId);
                setStatus("Registry descriptor imported");
              }
            })
          }
        >
          Choose registry / publication JSON…
        </button>
        <button onClick={() => setManual(!manual)}>Enter URL…</button>
      </div>
      {manual && (
        <div className="etl-manual">
          <label className="field-label">
            Backend URL
            <input
              value={url}
              placeholder="http://127.0.0.1:49173"
              onChange={(e) => setUrl(e.target.value)}
            />
          </label>
          <label className="field-label">
            ETL data directory
            <input value={root} onChange={(e) => setRoot(e.target.value)} />
          </label>
          {provider.chooseSource && (
            <button
              onClick={() =>
                provider.chooseSource!()
                  .then((path) => path && setRoot(path))
                  .catch((e) => setError(String(e)))
              }
            >
              Choose data directory…
            </button>
          )}
          <button
            disabled={busy || !url || !root}
            onClick={() =>
              act(async () => {
                const result = await provider.rpc<Installation>({
                  op: "etl-manual",
                  url,
                  dataRoot: root,
                });
                await refresh();
                setSelected(result.installationId);
                setManual(false);
                setStatus("Installation registered");
              })
            }
          >
            Test and register
          </button>
        </div>
      )}
      {discovery && !discovery.installations.length && (
        <p className="muted">
          No Bind installation is registered. Launch Bind once, then refresh.
          You can keep using standalone sources.
        </p>
      )}
      {discovery?.installations.map((value) => (
        <button
          className={`etl-installation ${selected === value.installation.installationId ? "selected" : ""}`}
          key={value.installation.installationId}
          onClick={() => {
            setSelected(value.installation.installationId);
            setProjects([]);
            setCredential("");
          }}
        >
          <span>
            <strong>{value.installation.name}</strong>
            <small>
              {value.installation.apiUrl || "Backend not started"} ·{" "}
              {value.installation.installationId.slice(0, 8)}
            </small>
          </span>
          <span>
            {value.online ? "Online" : "Offline"} ·{" "}
            {value.paired ? "Paired" : "Not paired"}
          </span>
        </button>
      ))}
      {connection && (
        <>
          <p className="small muted">
            Data: {connection.installation.dataRoot}
          </p>
          {connection.error && (
            <p className="small muted">{connection.error}</p>
          )}
          <div className="dialog-actions">
            <button
              disabled={busy || !connection.online}
              onClick={() =>
                act(async () => {
                  await provider.rpc({
                    op: "etl-test",
                    installationId: selected,
                  });
                  setStatus("Installation identity and protocol verified");
                })
              }
            >
              Test connection
            </button>
            <button
              disabled={busy || !connection.paired}
              onClick={() =>
                act(async () => {
                  await provider.rpc({
                    op: "etl-disconnect",
                    installationId: selected,
                  });
                  setProjects([]);
                  await refresh();
                  setStatus(
                    "Pairing credential removed; saved snapshots are retained",
                  );
                })
              }
            >
              Disconnect
            </button>
          </div>
          {!connection.paired && (
            <div className="etl-pair">
              <label className="field-label">
                Read-only credential from Bind → Settings
                <input
                  type="password"
                  autoComplete="new-password"
                  value={credential}
                  onChange={(e) => setCredential(e.target.value)}
                />
              </label>
              <button
                className="primary"
                disabled={busy || !connection.online || !credential}
                onClick={() =>
                  act(async () => {
                    await provider.rpc({
                      op: "etl-pair",
                      installationId: selected,
                      token: credential,
                    });
                    setCredential("");
                    await refresh();
                    await catalog();
                  })
                }
              >
                Pair Probe
              </button>
            </div>
          )}
          {connection.paired && (
            <button
              disabled={busy || !connection.online}
              onClick={() => act(catalog)}
            >
              List Bind projects
            </button>
          )}
        </>
      )}
      {source?.project && (
        <label className="check-row">
          <input
            type="checkbox"
            checked={existing}
            onChange={(e) => setExisting(e.target.checked)}
          />
          Link the current project and preserve its appearance and query
          settings
        </label>
      )}
      <div className="etl-projects">
        {projects.map((project) => (
          <div className="etl-project" key={project.id}>
            <span>
              <strong>{project.name}</strong>
              <small>
                {project.publication
                  ? `Published ${new Date(project.publication.publishedAt).toLocaleString()}`
                  : "No published data"}{" "}
                · {project.id.slice(0, 8)}
              </small>
            </span>
            <button
              disabled={busy || !project.publication || project.archived}
              title={
                !project.publication
                  ? "Run ingestion in Bind before linking"
                  : undefined
              }
              onClick={() =>
                act(() =>
                  onAction("etl-link", {
                    installationId: selected,
                    projectId: project.id,
                    ...(existing && source?.project
                      ? {
                          existingProjectId: source.project.id,
                          revision: source.workspace.revision,
                        }
                      : {}),
                  }),
                )
              }
            >
              Link project
            </button>
          </div>
        ))}
      </div>
      {link && (
        <div className="etl-current">
          <strong>
            {link.follow ? "Current ETL link" : "Unlinked pinned snapshot"}
          </strong>
          <p className="small muted">
            Project {link.projectId} · publication {link.publicationId}
            {link.publishedAt && (
              <> · published {new Date(link.publishedAt).toLocaleString()}</>
            )}
          </p>
          {projects.find((p) => p.id === link.projectId)?.publication && (
            <p className="status-note">
              {projects.find((p) => p.id === link.projectId).publication
                .publicationId === link.publicationId
                ? "The cached publication is current."
                : "A newer publication is available. Refresh explicitly to open it."}
            </p>
          )}
          <div className="dialog-actions">
            <button
              disabled={busy || !link.follow}
              onClick={() => act(() => onAction("etl-refresh", {}))}
            >
              Refresh publication
            </button>
            <button
              disabled={busy || !link.follow}
              onClick={() => act(() => onAction("etl-unlink", {}))}
            >
              Unlink project
            </button>
          </div>
          <p className="small muted">
            Detaching preserves data, settings, and pinned table versions. The
            graph mapping becomes editable.
          </p>
        </div>
      )}
      {discovery?.diagnostics.map((d) => (
        <p className="form-error" key={d.path}>
          {d.path}: {d.error}
        </p>
      ))}
      {error && (
        <p className="form-error" role="alert">
          <ErrorText message={error} />
        </p>
      )}
      {status && (
        <p className="status-note" role="status">
          {status}
        </p>
      )}
      <p className="small muted">
        Discovery: {discovery?.directory || "Resolving platform directory…"}
      </p>
    </div>
  );
}

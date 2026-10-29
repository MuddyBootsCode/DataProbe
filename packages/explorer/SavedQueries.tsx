import { useState } from "react";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import {
  faFolderPlus,
  faPlay,
  faPlus,
  faPen,
  faTrash,
  faXmark,
} from "@fortawesome/free-solid-svg-icons";
import type { QueryParameters, SavedQuery } from "./types";

interface Props {
  hasProject: boolean;
  queries: SavedQuery[];
  currentQuery: string;
  currentParameters: QueryParameters;
  onChange: (queries: SavedQuery[]) => void;
  onLoad: (query: SavedQuery) => void;
  onRun: (query: SavedQuery) => void;
  onCreateProject: () => void;
  onClose: () => void;
}

/** A project-owned query library with a small inline editor and explicit Run action. */
export function SavedQueries({
  hasProject,
  queries,
  currentQuery,
  currentParameters,
  onChange,
  onLoad,
  onRun,
  onCreateProject,
  onClose,
}: Props) {
  const [editing, setEditing] = useState<SavedQuery | null>(null);
  const [deleting, setDeleting] = useState<string | null>(null);
  const [error, setError] = useState("");

  function save() {
    if (!editing) return;
    const name = editing.name.trim(),
      query = editing.query.trim();
    if (!name || name.length > 80 || /[\x00-\x1f\x7f]/.test(name)) {
      setError("Use a name of 1–80 characters without control characters.");
      return;
    }
    if (!query || new TextEncoder().encode(query).length > 16_384) {
      setError("Query must be 1–16 KiB of text.");
      return;
    }
    if (
      queries.some(
        (item) =>
          item.id !== editing.id &&
          item.name.toLowerCase() === name.toLowerCase(),
      )
    ) {
      setError("Choose a different name for this project.");
      return;
    }
    const next = { ...editing, name, query };
    onChange(
      queries.some((item) => item.id === editing.id)
        ? queries.map((item) => (item.id === editing.id ? next : item))
        : [...queries, next],
    );
    setEditing(null);
    setError("");
  }

  return (
    <aside className="saved-queries" aria-label="Saved queries">
      <div className="saved-queries-header">
        <strong>Saved queries</strong>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close saved queries"
        >
          <FontAwesomeIcon icon={faXmark} />
        </button>
      </div>
      {!hasProject ? (
        <div className="saved-queries-empty">
          <p>
            Create a project to save queries alongside its source and
            appearance.
          </p>
          <button type="button" onClick={onCreateProject}>
            <FontAwesomeIcon icon={faFolderPlus} /> Create project
          </button>
        </div>
      ) : (
        <>
          <button
            type="button"
            className="saved-query-create"
            disabled={!currentQuery.trim()}
            onClick={() => {
              setEditing({
                id: crypto.randomUUID(),
                name: "",
                query: currentQuery,
                parameters: { ...currentParameters },
              });
              setDeleting(null);
              setError("");
            }}
          >
            <FontAwesomeIcon icon={faPlus} /> Save current query
          </button>
          {editing && (
            <div className="saved-query-form">
              <label>
                Name
                <input
                  autoFocus
                  maxLength={80}
                  value={editing.name}
                  onChange={(event) =>
                    setEditing({ ...editing, name: event.target.value })
                  }
                  onKeyDown={(event) => {
                    if (event.key === "Enter") save();
                    if (event.key === "Escape") setEditing(null);
                  }}
                />
              </label>
              <label>
                Cypher query
                <textarea
                  rows={5}
                  value={editing.query}
                  onChange={(event) =>
                    setEditing({ ...editing, query: event.target.value })
                  }
                />
              </label>
              {Object.keys(editing.parameters).length > 0 && (
                <p className="small muted">
                  {Object.keys(editing.parameters).length} bound filter values
                  retained
                </p>
              )}
              {error && (
                <p className="error" role="alert">
                  {error}
                </p>
              )}
              <div className="saved-query-actions">
                <button type="button" onClick={() => setEditing(null)}>
                  Cancel
                </button>
                <button type="button" onClick={save}>
                  Save query
                </button>
              </div>
            </div>
          )}
          {queries.length === 0 && !editing && (
            <p className="saved-queries-empty">
              No saved queries in this project.
            </p>
          )}
          <div className="saved-query-list">
            {queries.map((item) => (
              <div className="saved-query-row" key={item.id}>
                <div className="saved-query-main">
                  <strong>{item.name}</strong>
                  <code title={item.query}>
                    {item.query.replace(/\s+/g, " ")}
                  </code>
                </div>
                {deleting === item.id ? (
                  <div className="saved-query-actions">
                    <span>Delete?</span>
                    <button
                      type="button"
                      onClick={() => {
                        onChange(
                          queries.filter((query) => query.id !== item.id),
                        );
                        setDeleting(null);
                        if (editing?.id === item.id) setEditing(null);
                      }}
                    >
                      Delete
                    </button>
                    <button type="button" onClick={() => setDeleting(null)}>
                      Cancel
                    </button>
                  </div>
                ) : (
                  <div className="saved-query-actions">
                    <button
                      type="button"
                      onClick={() => onLoad(item)}
                      title={`Load ${item.name}`}
                    >
                      Load
                    </button>
                    <button
                      type="button"
                      onClick={() => onRun(item)}
                      title={`Run ${item.name}`}
                    >
                      <FontAwesomeIcon icon={faPlay} />
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setEditing({
                          ...item,
                          parameters: { ...item.parameters },
                        });
                        setDeleting(null);
                        setError("");
                      }}
                      title={`Edit ${item.name}`}
                    >
                      <FontAwesomeIcon icon={faPen} />
                    </button>
                    <button
                      type="button"
                      onClick={() => setDeleting(item.id)}
                      title={`Delete ${item.name}`}
                    >
                      <FontAwesomeIcon icon={faTrash} />
                    </button>
                  </div>
                )}
              </div>
            ))}
          </div>
        </>
      )}
    </aside>
  );
}

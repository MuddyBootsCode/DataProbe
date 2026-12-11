import { useEffect, useMemo, useState } from "react";
import type { Value } from "./types";
import { valueEntries, valuePath } from "./value-presentation";

export function ValueView({
  value,
  compact = false,
}: {
  value: Value;
  compact?: boolean;
}) {
  const [limit, setLimit] = useState(100);
  useEffect(() => setLimit(100), [value]);
  const { entries, more } = useMemo(
    () => valueEntries(value, compact ? 4 : limit),
    [value, compact, limit],
  );
  if (entries.length === 1 && !entries[0].path.length)
    return <AtomicValue value={entries[0].value} compact={compact} />;
  return (
    <div className={compact ? "value-preview" : "value-details"}>
      <dl className="flat-values">
        {entries.map((entry) => (
          <div key={JSON.stringify(entry.path)}>
            <dt>{valuePath(entry.path)}</dt>
            <dd>
              <AtomicValue value={entry.value} compact={compact} />
            </dd>
          </div>
        ))}
      </dl>
      {more &&
        (compact ? (
          <span className="small muted">More in details</span>
        ) : (
          <button
            className="value-more"
            onClick={() => setLimit((count) => count + 100)}
          >
            Show next 100 values
          </button>
        ))}
    </div>
  );
}

/** Small lists are visible inline; only unusually long lists need a single load-more action. */
function AtomicValue({ value, compact }: { value: Value; compact: boolean }) {
  const [limit, setLimit] = useState(100);
  useEffect(() => setLimit(100), [value]);
  if (value === null) return <span className="null-value">null</span>;
  if (Array.isArray(value)) {
    const shown = compact ? 4 : limit;
    return value.length ? (
      <span className="value-list">
        {value.slice(0, shown).map((item, index) => (
          <span className="value-item" key={index}>
            {item === null ? (
              <span className="null-value">null</span>
            ) : item === "" ? (
              '""'
            ) : (
              String(item)
            )}
          </span>
        ))}
        {value.length > shown &&
          (compact ? (
            <span className="muted">+{value.length - shown} items</span>
          ) : (
            <button
              className="value-more"
              onClick={() => setLimit((count) => count + 100)}
            >
              Show next 100 items
            </button>
          ))}
      </span>
    ) : (
      <span className="muted">Empty list</span>
    );
  }
  if (typeof value === "object")
    return <span className="muted">Empty object</span>;
  return (
    <span className={`property-value ${compact ? "value-preview" : ""}`}>
      {value === "" ? '""' : String(value)}
    </span>
  );
}

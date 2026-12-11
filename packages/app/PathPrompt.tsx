import { useState } from "react";
import {
  MAX_PATH_STEPS,
  type PathDirection,
  type PathMode,
  type PathSettings,
} from "./path-query";

/** Path settings chosen before the search runs; the step limit is always set. */
export function PathPrompt({
  from,
  to,
  initial,
  onRun,
  onCancel,
}: {
  from: string;
  to: string;
  initial: PathSettings;
  onRun: (settings: PathSettings) => void;
  onCancel: () => void;
}) {
  const [settings, setSettings] = useState(initial);
  return (
    <form
      className="query-prompt path-prompt"
      onSubmit={(e) => {
        e.preventDefault();
        onRun(settings);
      }}
    >
      <p>
        From <strong>{from}</strong> to <strong>{to}</strong>
      </p>
      <label>
        Routes
        <select
          autoFocus
          value={settings.mode}
          onChange={(e) =>
            setSettings({ ...settings, mode: e.target.value as PathMode })
          }
        >
          <option value="shortest">Shortest path</option>
          <option value="all">All shortest paths</option>
        </select>
      </label>
      <label>
        Up to {settings.steps} {settings.steps === 1 ? "step" : "steps"}
        <input
          type="range"
          min={1}
          max={MAX_PATH_STEPS}
          value={settings.steps}
          onChange={(e) =>
            setSettings({ ...settings, steps: Number(e.target.value) })
          }
        />
      </label>
      <label>
        Direction
        <select
          value={settings.direction}
          onChange={(e) =>
            setSettings({
              ...settings,
              direction: e.target.value as PathDirection,
            })
          }
        >
          <option value="either">Either way</option>
          <option value="outgoing">Follow relationship direction</option>
        </select>
        <small>A route may follow any relationship types.</small>
      </label>
      <div className="dialog-actions">
        <button type="button" onClick={onCancel}>
          Cancel
        </button>
        <button type="submit" className="primary">
          Find path
        </button>
      </div>
    </form>
  );
}

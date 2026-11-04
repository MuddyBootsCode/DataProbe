import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { faCircleInfo } from "@fortawesome/free-solid-svg-icons";
import type { ReactNode } from "react";

/** Info icon with rules behind it; Enter/Space toggles, Escape closes without closing a parent dialog. */
export function InfoTip({
  label,
  below,
  children,
}: {
  label: string;
  below?: boolean;
  children: ReactNode;
}) {
  return (
    <details
      className={`parameter-help info-tip${below ? " below" : ""}`}
      onKeyDown={(event) => {
        if (event.key === "Escape" && event.currentTarget.open) {
          event.currentTarget.open = false;
          event.preventDefault();
          event.stopPropagation();
        }
      }}
    >
      <summary aria-label={label} title={label}>
        <FontAwesomeIcon icon={faCircleInfo} />
      </summary>
      <div role="note" aria-label={label}>
        {children}
      </div>
    </details>
  );
}

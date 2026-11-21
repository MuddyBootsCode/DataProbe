import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { faCircleInfo } from "@fortawesome/free-solid-svg-icons";
import type { ReactNode } from "react";

/** Info icon with rules behind it; Enter/Space toggles. Dismissal (outside click, Escape) comes from `usePopupDismissal`. */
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
      data-popup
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

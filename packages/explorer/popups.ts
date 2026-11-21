import { useEffect } from "react";

/**
 * Floating popups are `<details data-popup>` elements positioned over other content.
 * One document-level controller gives them all the same dismissal rules:
 * - a pointer-down or focus outside a popup closes it;
 * - Escape closes the innermost open popup from anywhere and returns focus to its summary;
 * - opening a popup closes every other popup except the ones containing it.
 * Inline disclosures (plain `<details>`) are left alone.
 */
export const POPUP_ATTRIBUTE = "data-popup";
const OPEN_POPUPS = `details[${POPUP_ATTRIBUTE}][open]`;

interface Containing {
  contains(other: unknown): boolean;
}

/** Open popups that do not contain `target`, i.e. the ones an interaction at `target` dismisses. */
export function popupsOutside<T extends Containing>(
  open: readonly T[],
  target: unknown,
): T[] {
  return open.filter((popup) => popup !== target && !popup.contains(target));
}

/** Popups to close when `opened` opens: all others except its ancestors. */
export function popupsToCloseOnOpen<T extends Containing>(
  open: readonly T[],
  opened: T,
): T[] {
  return open.filter((popup) => popup !== opened && !popup.contains(opened));
}

/** Popups are listed in document order, so the last open one is the innermost. */
export function innermostPopup<T>(open: readonly T[]): T | undefined {
  return open[open.length - 1];
}

function openPopups(doc: Document): HTMLDetailsElement[] {
  return [...doc.querySelectorAll<HTMLDetailsElement>(OPEN_POPUPS)];
}

function close(popups: HTMLDetailsElement[]) {
  for (const popup of popups) popup.open = false;
}

/** Installs the controller on `doc`; returns a function that removes it. */
export function installPopupDismissal(doc: Document): () => void {
  const dismissOutside = (event: Event) =>
    close(popupsOutside(openPopups(doc), event.target));
  const onToggle = (event: Event) => {
    const opened = event.target;
    if (
      !(opened instanceof HTMLDetailsElement) ||
      !opened.open ||
      !opened.hasAttribute(POPUP_ATTRIBUTE)
    )
      return;
    close(popupsToCloseOnOpen(openPopups(doc), opened));
  };
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key !== "Escape" || event.defaultPrevented) return;
    const popup = innermostPopup(openPopups(doc));
    if (!popup) return;
    popup.open = false;
    popup.querySelector<HTMLElement>(":scope > summary")?.focus();
    // Keeps an enclosing dialog open; the next Escape closes it.
    event.preventDefault();
    event.stopPropagation();
  };
  doc.addEventListener("pointerdown", dismissOutside, true);
  doc.addEventListener("focusin", dismissOutside);
  // `toggle` does not bubble, so listen in the capture phase.
  doc.addEventListener("toggle", onToggle, true);
  doc.addEventListener("keydown", onKeyDown);
  return () => {
    doc.removeEventListener("pointerdown", dismissOutside, true);
    doc.removeEventListener("focusin", dismissOutside);
    doc.removeEventListener("toggle", onToggle, true);
    doc.removeEventListener("keydown", onKeyDown);
  };
}

let installs = 0;
let uninstall: (() => void) | null = null;

/** Mounts the popup controller once per document, however many components ask for it. */
export function usePopupDismissal() {
  useEffect(() => {
    if (installs++ === 0) uninstall = installPopupDismissal(document);
    return () => {
      if (--installs === 0) {
        uninstall?.();
        uninstall = null;
      }
    };
  }, []);
}

// @vitest-environment jsdom
import { act, createRef } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { NavTooltip } from "./NavTooltip";

afterEach(() => vi.useRealTimers());

async function mount(enabled: boolean) {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const container = document.createElement("div");
  document.body.append(container);
  const ref = createRef<HTMLElement>();
  const root = createRoot(container);
  await act(async () =>
    root.render(
      <aside ref={ref}>
        <NavTooltip container={ref} enabled={enabled} />
        <button className="nav-item" aria-label="Schema">
          <svg />
        </button>
      </aside>,
    ),
  );
  return { container, button: container.querySelector("button")! };
}

const hover = (target: Element) =>
  target.dispatchEvent(new MouseEvent("pointerover", { bubbles: true }));

it("names a collapsed navigation icon shortly after hover and hides it on leave", async () => {
  vi.useFakeTimers();
  const { container, button } = await mount(true);
  await act(async () => hover(button.querySelector("svg")!));
  expect(container.querySelector('[role="tooltip"]')).toBeNull();
  await act(async () => vi.advanceTimersByTime(150));
  expect(container.querySelector('[role="tooltip"]')!.textContent).toBe(
    "Schema",
  );
  await act(async () =>
    button.dispatchEvent(new MouseEvent("pointerout", { bubbles: true })),
  );
  expect(container.querySelector('[role="tooltip"]')).toBeNull();
});

it("shows nothing while the navigation is expanded", async () => {
  vi.useFakeTimers();
  const { container, button } = await mount(false);
  await act(async () => hover(button));
  await act(async () => vi.advanceTimersByTime(500));
  expect(container.querySelector('[role="tooltip"]')).toBeNull();
});

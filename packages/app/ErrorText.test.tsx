// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it } from "vitest";
import { ErrorText } from "./ErrorText";

it("toggles the raw error with More Info / Less Info", async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const container = document.createElement("div");
  const root = createRoot(container);
  await act(async () =>
    root.render(<ErrorText message="Source session changed; reopen" />),
  );
  const toggle = container.querySelector("button")!;
  expect(toggle.textContent).toBe("More Info");
  expect(container.querySelector("code")).toBeNull();

  await act(async () => toggle.click());
  expect(toggle.textContent).toBe("Less Info");
  expect(container.querySelector("code")!.textContent).toBe(
    "Source session changed; reopen",
  );

  await act(async () => toggle.click());
  expect(toggle.textContent).toBe("More Info");
  expect(container.querySelector("code")).toBeNull();
  await act(async () => root.unmount());
});

it("puts the service's raw detail behind More Info", async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const container = document.createElement("div");
  const root = createRoot(container);
  await act(async () =>
    root.render(
      <ErrorText
        message={{
          text: "SET isn't supported: DataProbe runs read-only queries.",
          detail: "Unsupported Cypher feature: SET (line 2, column 1).",
        }}
      />,
    ),
  );
  expect(container.textContent).toBe(
    "SET isn't supported: DataProbe runs read-only queries. More Info",
  );
  await act(async () => container.querySelector("button")!.click());
  expect(container.querySelector("code")!.textContent).toBe(
    "Unsupported Cypher feature: SET (line 2, column 1).",
  );
  await act(async () => root.unmount());
});

// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { SavedQueries } from "./SavedQueries";
import type { SavedQuery } from "./types";

const queries: SavedQuery[] = [
  {
    id: "a",
    name: "Everyone",
    query: "MATCH (p:Person) RETURN p",
    parameters: {},
  },
  {
    id: "b",
    name: "Connections",
    query: "MATCH (p:Person)--(q) WHERE p.id = $nodeKey RETURN q",
    parameters: {},
    nodeType: "Person",
  },
];

async function render(hasProject: boolean) {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const onRun = vi.fn(),
    onCreateProject = vi.fn();
  const container = document.createElement("div");
  const root = createRoot(container);
  await act(async () =>
    root.render(
      <SavedQueries
        nodeTypes={["Person"]}
        hasProject={hasProject}
        queries={queries}
        currentQuery="RETURN 1"
        currentParameters={{}}
        onChange={vi.fn()}
        onLoad={vi.fn()}
        onRun={onRun}
        onCreateProject={onCreateProject}
        onClose={vi.fn()}
      />,
    ),
  );
  const titles = [...container.querySelectorAll("button[title]")].map(
    (button) => button.getAttribute("title"),
  );
  return { container, root, titles, onRun, onCreateProject };
}

it("lists the dataset's queries read-only without a project", async () => {
  const { container, root, titles, onRun, onCreateProject } =
    await render(false);
  expect(container.textContent).toContain("Create a project to add or edit");
  expect(container.textContent).toContain("Person nodes");
  // Connections needs a Person for $nodeKey, so it points to Properties instead of Run.
  expect(titles).toEqual(["Load Everyone", "Run Everyone", "Load Connections"]);
  expect(container.textContent).toContain(
    "Select a Person and run from Properties → Saved queries",
  );
  expect(container.textContent).not.toContain("Save current query");

  await act(async () =>
    container
      .querySelector<HTMLButtonElement>('[title="Run Everyone"]')!
      .click(),
  );
  expect(onRun).toHaveBeenCalledWith(queries[0]);
  await act(async () =>
    [...container.querySelectorAll("button")]
      .find((button) => button.textContent?.includes("Create project"))!
      .click(),
  );
  expect(onCreateProject).toHaveBeenCalled();
  await act(async () => root.unmount());
});

it("keeps New, Edit and Delete for projects", async () => {
  const { container, root, titles } = await render(true);
  expect(container.textContent).not.toContain("Create project");
  expect(container.textContent).toContain("Save current query");
  expect(titles).toContain("Edit Everyone");
  expect(titles).toContain("Delete Connections");
  await act(async () => root.unmount());
});

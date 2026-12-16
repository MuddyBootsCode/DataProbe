// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { EditorView } from "@codemirror/view";
import { forEachDiagnostic } from "@codemirror/lint";
import { expect, it } from "vitest";
import { markRange, QueryEditor, type QueryMark } from "./QueryEditor";

it("marks the word at the engine's line and character column", () => {
  const doc = "MATCH (p:Person RETURN p.name";
  const { from, to } = markRange(doc, 1, 17);
  expect(doc.slice(from, to)).toBe("RETURN");
  const multi = "MATCH (n)\nRETURN n.";
  expect(markRange(multi, 2, 10)).toEqual({ from: 19, to: 19 });
  // A character outside the BMP is one engine column but two editor units.
  const emoji = "MATCH (n {name: '😀'}) RETURNS n";
  const r = markRange(emoji, 1, 23);
  expect(emoji.slice(r.from, r.to)).toBe("RETURNS");
});

it("shows the mark only while the query is the text that failed", async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  // jsdom has no layout; CodeMirror measures text ranges to place the gutter marker.
  Range.prototype.getClientRects ??= () => [] as unknown as DOMRectList;
  Range.prototype.getBoundingClientRect ??= () => new DOMRect();
  const query = "MATCH (p:Person RETURN p.name";
  const mark: QueryMark = {
    query,
    line: 1,
    column: 17,
    message: "Syntax error",
  };
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  const render = (value: string) =>
    act(async () =>
      root.render(
        <QueryEditor
          value={value}
          mark={mark}
          onChange={() => {}}
          onRun={() => {}}
        />,
      ),
    );
  const marked = () => {
    const view = EditorView.findFromDOM(
      container.querySelector<HTMLElement>(".cm-editor")!,
    )!;
    const words: string[] = [];
    forEachDiagnostic(view.state, (_, from, to) =>
      words.push(view.state.sliceDoc(from, to)),
    );
    return words;
  };

  await render(query);
  expect(marked()).toEqual(["RETURN"]);
  await render(query + " ");
  expect(marked()).toEqual([]);
  await render(query);
  expect(marked()).toEqual(["RETURN"]);
  await act(async () => root.unmount());
  container.remove();
});

it("renders SQL mode with SQL aria-label and marks SQL syntax errors", async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  Range.prototype.getClientRects ??= () => [] as unknown as DOMRectList;
  Range.prototype.getBoundingClientRect ??= () => new DOMRect();
  const query = "SELECT FROM people";
  const mark: QueryMark = {
    query,
    line: 1,
    column: 8,
    message: "Expected expression",
  };
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  await act(async () =>
    root.render(
      <QueryEditor
        value={query}
        language="sql"
        mark={mark}
        onChange={() => {}}
        onRun={() => {}}
      />,
    ),
  );
  expect(container.querySelector('[aria-label="SQL query"]')).not.toBeNull();
  const view = EditorView.findFromDOM(
    container.querySelector<HTMLElement>(".cm-editor")!,
  )!;
  const words: string[] = [];
  forEachDiagnostic(view.state, (_, from, to) =>
    words.push(view.state.sliceDoc(from, to)),
  );
  expect(words).toEqual(["FROM"]);
  await act(async () => root.unmount());
  container.remove();
});

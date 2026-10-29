import { useEffect, useRef } from "react";
import { EditorView, keymap } from "@codemirror/view";
import {
  StreamLanguage,
  HighlightStyle,
  syntaxHighlighting,
} from "@codemirror/language";
import { tags } from "@lezer/highlight";
import { cypher } from "@codemirror/legacy-modes/mode/cypher";
import { basicSetup } from "codemirror";
import type { Mapping, Table } from "./types";
import { schemaCompletions } from "./query-completion";

/** CodeMirror owns text editing; the enclosing workspace owns execution and results. */
export function QueryEditor({
  value,
  onChange,
  onRun,
  mapping = null,
  tables = [],
}: {
  value: string;
  onChange: (value: string) => void;
  onRun: () => void;
  mapping?: Mapping | null;
  tables?: Table[];
}) {
  const host = useRef<HTMLDivElement>(null),
    view = useRef<EditorView | null>(null),
    callbacks = useRef({ onChange, onRun, value, mapping, tables });
  callbacks.current = { onChange, onRun, value, mapping, tables };
  useEffect(() => {
    if (!host.current) return;
    const language = StreamLanguage.define(cypher);
    view.current = new EditorView({
      doc: value,
      parent: host.current,
      extensions: [
        basicSetup,
        language,
        language.data.of({
          autocomplete: (context: {
            state: { doc: { toString(): string } };
            pos: number;
            explicit: boolean;
          }) =>
            schemaCompletions(
              context.state.doc.toString(),
              context.pos,
              callbacks.current.mapping,
              callbacks.current.tables,
              context.explicit,
            ),
        }),
        syntaxHighlighting(
          HighlightStyle.define([
            { tag: tags.keyword, color: "var(--syntax-keyword)" },
            { tag: tags.string, color: "var(--syntax-string)" },
            { tag: tags.number, color: "var(--syntax-number)" },
            { tag: tags.variableName, color: "var(--text)" },
            { tag: tags.typeName, color: "var(--syntax-type)" },
            { tag: tags.comment, color: "var(--muted)" },
          ]),
        ),
        keymap.of([
          {
            key: "Mod-Enter",
            run: () => {
              callbacks.current.onRun();
              return true;
            },
          },
        ]),
        EditorView.updateListener.of((update) => {
          if (
            update.docChanged &&
            update.state.doc.toString() !== callbacks.current.value
          )
            callbacks.current.onChange(update.state.doc.toString());
        }),
        EditorView.contentAttributes.of({ "aria-label": "Cypher query" }),
        EditorView.theme(
          {
            "&": {
              backgroundColor: "var(--editor-bg)",
              color: "var(--text)",
              height: "100%",
            },
            ".cm-scroller": {
              fontFamily: "ui-monospace, SFMono-Regular, monospace",
              fontSize: "12px",
            },
            ".cm-gutters": {
              backgroundColor: "var(--editor-bg)",
              color: "var(--muted)",
              border: "none",
            },
            ".cm-activeLine": { backgroundColor: "var(--editor-active)" },
            ".cm-activeLineGutter": { backgroundColor: "var(--editor-active)" },
            "&.cm-focused": { outline: "none" },
            ".cm-cursor": { borderLeftColor: "var(--focus)" },
          },
          { dark: true },
        ),
      ],
    });
    return () => {
      view.current?.destroy();
      view.current = null;
    };
  }, []);
  useEffect(() => {
    const editor = view.current;
    if (editor && editor.state.doc.toString() !== value)
      editor.dispatch({
        changes: { from: 0, to: editor.state.doc.length, insert: value },
      });
  }, [value]);
  return <div className="query-editor" ref={host} />;
}

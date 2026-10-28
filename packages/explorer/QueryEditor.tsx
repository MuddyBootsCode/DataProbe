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

/** CodeMirror owns text editing; the enclosing workspace owns execution and results. */
export function QueryEditor({
  value,
  onChange,
  onRun,
}: {
  value: string;
  onChange: (value: string) => void;
  onRun: () => void;
}) {
  const host = useRef<HTMLDivElement>(null),
    view = useRef<EditorView | null>(null),
    callbacks = useRef({ onChange, onRun });
  callbacks.current = { onChange, onRun };
  useEffect(() => {
    if (!host.current) return;
    view.current = new EditorView({
      doc: value,
      parent: host.current,
      extensions: [
        basicSetup,
        StreamLanguage.define(cypher),
        syntaxHighlighting(
          HighlightStyle.define([
            { tag: tags.keyword, color: "#bda8ff" },
            { tag: tags.string, color: "#8fceb0" },
            { tag: tags.number, color: "#e8bc7a" },
            { tag: tags.variableName, color: "#d6e4f8" },
            { tag: tags.typeName, color: "#9dccff" },
            { tag: tags.comment, color: "#7f93ae" },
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
          if (update.docChanged)
            callbacks.current.onChange(update.state.doc.toString());
        }),
        EditorView.contentAttributes.of({ "aria-label": "Cypher query" }),
        EditorView.theme(
          {
            "&": {
              backgroundColor: "#141821",
              color: "#dce7f6",
              height: "100%",
            },
            ".cm-scroller": {
              fontFamily: "ui-monospace, SFMono-Regular, monospace",
              fontSize: "12px",
            },
            ".cm-gutters": {
              backgroundColor: "#141821",
              color: "#58677c",
              border: "none",
            },
            ".cm-activeLine": { backgroundColor: "#1b2230" },
            ".cm-activeLineGutter": { backgroundColor: "#1b2230" },
            "&.cm-focused": { outline: "none" },
            ".cm-cursor": { borderLeftColor: "#9dbfff" },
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

import { useEffect, useRef } from "react";
import Editor, { loader, type OnMount } from "@monaco-editor/react";
import * as monaco from "monaco-editor";

let monacoConfigured = false;

function ensureMonacoConfigured() {
  if (monacoConfigured) return;
  monacoConfigured = true;

  const globalSelf = self as unknown as {
    MonacoEnvironment?: {
      getWorker: (_moduleId: string, label: string) => Worker;
    };
  };

  globalSelf.MonacoEnvironment = {
    getWorker(_moduleId: string, label: string) {
      if (label === "json") {
        return new Worker(
          new URL("monaco-editor/esm/vs/language/json/json.worker.js", import.meta.url),
          { type: "module" },
        );
      }
      if (label === "css" || label === "scss" || label === "less") {
        return new Worker(
          new URL("monaco-editor/esm/vs/language/css/css.worker.js", import.meta.url),
          { type: "module" },
        );
      }
      if (label === "html" || label === "handlebars" || label === "razor") {
        return new Worker(
          new URL("monaco-editor/esm/vs/language/html/html.worker.js", import.meta.url),
          { type: "module" },
        );
      }
      if (label === "typescript" || label === "javascript") {
        return new Worker(
          new URL("monaco-editor/esm/vs/language/typescript/ts.worker.js", import.meta.url),
          { type: "module" },
        );
      }
      return new Worker(
        new URL("monaco-editor/esm/vs/editor/editor.worker.js", import.meta.url),
        { type: "module" },
      );
    },
  };

  loader.config({ monaco });
}

ensureMonacoConfigured();

interface CodeEditorProps {
  value: string;
  onChange?: (val: string) => void;
  language?: string;
  readOnly?: boolean;
  height?: string | number;
  onCtrlEnter?: () => void;
  minimap?: boolean;
}

export function CodeEditor({
  value,
  onChange,
  language = "plaintext",
  readOnly = false,
  height = "100%",
  onCtrlEnter,
  minimap = false,
}: CodeEditorProps) {
  const ctrlEnterRef = useRef(onCtrlEnter);

  useEffect(() => {
    ctrlEnterRef.current = onCtrlEnter;
  }, [onCtrlEnter]);

  const handleMount: OnMount = (editor, monacoApi) => {
    monacoApi.editor.defineTheme("novas3-dark", {
      base: "vs-dark",
      inherit: true,
      rules: [
        { token: "comment", foreground: "5E6475", fontStyle: "italic" },
        { token: "keyword", foreground: "60A5FA" },
        { token: "string", foreground: "93C5FD" },
        { token: "number", foreground: "CBD5E1" },
      ],
      colors: {
        "editor.background": "#0A0B0E",
        "editor.foreground": "#ECEEF2",
        "editorLineNumber.foreground": "#4B505E",
        "editorLineNumber.activeForeground": "#9499A6",
        "editor.lineHighlightBackground": "#13161F",
        "editor.selectionBackground": "#192338",
        "editorCursor.foreground": "#3B82F6",
        "editorGutter.background": "#0A0B0E",
      },
    });
    monacoApi.editor.setTheme("novas3-dark");

    editor.addCommand(monacoApi.KeyMod.CtrlCmd | monacoApi.KeyCode.Enter, () => {
      ctrlEnterRef.current?.();
    });
  };

  return (
    <Editor
      height={height}
      language={language}
      value={value}
      theme="vs-dark"
      onMount={handleMount}
      onChange={(v) => onChange?.(v ?? "")}
      options={{
        readOnly,
        minimap: { enabled: minimap },
        fontSize: 12,
        fontFamily: "'JetBrains Mono', 'Cascadia Mono', 'Consolas', monospace",
        lineNumbersMinChars: 3,
        scrollBeyondLastLine: false,
        automaticLayout: true,
        padding: { top: 8, bottom: 8 },
        renderLineHighlight: "line",
        wordWrap: "on",
        tabSize: 2,
      }}
    />
  );
}

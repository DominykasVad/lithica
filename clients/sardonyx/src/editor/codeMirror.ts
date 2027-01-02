/**
 * The large editor's text field, made with CodeMirror. Only src/editor/load.ts
 * imports this, on demand: it is larger than the page that uses it.
 */
import {
  autocompletion,
  type Completion,
  type CompletionContext,
  type CompletionResult,
  closeBrackets,
  closeBracketsKeymap,
  closeCompletion,
  completionStatus,
  pickedCompletion,
} from "@codemirror/autocomplete";
import {
  history,
  historyKeymap,
  insertNewline,
  isolateHistory,
  redo,
  redoDepth,
  standardKeymap,
  undo,
  undoDepth,
} from "@codemirror/commands";
import { json } from "@codemirror/lang-json";
import { HighlightStyle, syntaxHighlighting } from "@codemirror/language";
import { type Diagnostic, linter, lintGutter } from "@codemirror/lint";
import {
  closeSearchPanel,
  findNext,
  findPrevious,
  openSearchPanel,
  search,
  searchPanelOpen,
} from "@codemirror/search";
import { Compartment, EditorState, type Extension } from "@codemirror/state";
import {
  Decoration,
  type DecorationSet,
  EditorView,
  keymap,
  lineNumbers,
  ViewPlugin,
  type ViewUpdate,
} from "@codemirror/view";
import { tags } from "@lezer/highlight";
import { pictureInsertion } from "@/text/insertPicture";
import { jsonErrors } from "./jsonErrors";
import { MACRO_START, macroRest, macroText } from "./macros";
import { type MarkKind, textMarks } from "./marks";
import { textChanges } from "./textChanges";

/** `text` is what a card says: prose with macros in it. */
export type TextKind = "text" | "json";

export type Finding = "find" | "replace";

/** What the toolbar shows of the editor. */
export interface EditorStatus {
  canUndo: boolean;
  canRedo: boolean;
  finding: Finding | null;
}

export interface TextEditor {
  focus(): void;
  undo(): void;
  redo(): void;
  /** Opens the find panel, with the replacing or without, or closes it. */
  find(what: Finding | null): void;
  insertMacro(name: string): void;
  /** Puts a picture, as Markdown writes it, where the cursor is. */
  insertPicture(picture: string): void;
  /** Takes a text that was changed outside, the cursor in its place. */
  setText(text: string): void;
  /** Closes the innermost thing that is open; false when nothing was. */
  escape(): boolean;
  destroy(): void;
}

export interface EditorOptions {
  parent: HTMLElement;
  /** what a screen reader calls the text */
  label: string;
  text: string;
  kind: TextKind;
  selection: { from: number; to: number };
  /** the macros to suggest, as they are now */
  macros(): readonly string[];
  onChange(text: string): void;
  onStatus(status: EditorStatus): void;
}

const MARKS: Record<MarkKind, Decoration> = {
  macro: Decoration.mark({
    class: "rounded-sm bg-macro text-macro-foreground",
    attributes: { spellcheck: "false" },
  }),
  em: Decoration.mark({ class: "text-link italic" }),
  strong: Decoration.mark({ class: "font-semibold text-link" }),
  picture: Decoration.mark({ class: "text-ok", attributes: { spellcheck: "false" } }),
};

// a line can be the whole text: this much of it is read beyond what is drawn
const REACH = 2_000;

/** The marks of what is drawn, not of the whole text. */
function drawnMarks({ state, visibleRanges }: EditorView): DecorationSet {
  const marks = [];
  let done = 0;
  for (const { from, to } of visibleRanges) {
    const start = Math.max(done, from - REACH, state.doc.lineAt(from).from);
    const end = Math.min(to + REACH, state.doc.lineAt(to).to);
    for (const mark of textMarks(state.sliceDoc(start, end))) {
      marks.push(MARKS[mark.kind].range(start + mark.from, start + mark.to));
    }
    done = Math.max(done, end);
  }
  return Decoration.set(marks, true);
}

const colours = ViewPlugin.fromClass(
  class {
    marks: DecorationSet;
    constructor(view: EditorView) {
      this.marks = drawnMarks(view);
    }
    update(update: ViewUpdate) {
      if (update.docChanged || update.viewportChanged) {
        this.marks = drawnMarks(update.view);
      }
    }
  },
  { decorations: (plugin) => plugin.marks },
);

/** Puts a macro where one is being typed: its `}}` may be there already. */
function finishMacro(
  view: EditorView,
  name: string,
  from: number,
  to: number,
  completion?: Completion,
) {
  const insert = macroText(name);
  view.dispatch({
    changes: {
      from,
      to: to + macroRest(view.state.sliceDoc(to, to + 200)),
      insert,
    },
    selection: { anchor: from + insert.length },
    scrollIntoView: true,
    userEvent: "input.complete",
    annotations: [
      isolateHistory.of("full"),
      ...(completion ? [pickedCompletion.of(completion)] : []),
    ],
  });
}

function suggestMacros(macros: () => readonly string[]) {
  return (context: CompletionContext): CompletionResult | null => {
    const start = context.matchBefore(MACRO_START);
    return start
      ? {
          // after the braces, so that the names are what is matched
          from: start.from + 2,
          validFor: /^[^{}\n]*$/,
          options: macros().map((name, i) => ({
            label: name,
            displayLabel: macroText(name),
            // in the strip's order
            boost: -Math.min(i, 99),
            apply: (view, completion, from, to) =>
              finishMacro(view, name, from - 2, to, completion),
          })),
        }
      : null;
  };
}

/** What a card's text needs: a plain field's typing, and macros. */
const prose = (macros: () => readonly string[]): Extension => [
  EditorState.languageData.of(() => [
    { closeBrackets: { brackets: ["(", "[", "{", '"', "*"], before: ')]}"*.,:;!?>' } },
  ]),
  // as in a plain field: no indentation, no line between brackets
  keymap.of([{ key: "Enter", run: insertNewline, shift: insertNewline }]),
  autocompletion({ override: [suggestMacros(macros)], icons: false }),
  colours,
  EditorView.contentAttributes.of({
    spellcheck: "true",
    autocorrect: "on",
    autocapitalize: "sentences",
    writingsuggestions: "true",
  }),
];

const JSON_COLOURS = HighlightStyle.define([
  { tag: tags.propertyName, class: "text-link" },
  { tag: tags.string, class: "text-ok" },
  { tag: [tags.number, tags.bool, tags.null], class: "text-warn" },
]);

const data: Extension = [
  json(),
  syntaxHighlighting(JSON_COLOURS),
  lineNumbers(),
  // our own reading: the browser's message has no place in Safari
  linter(
    (view): Diagnostic[] =>
      jsonErrors(view.state.doc.toString()).map((error) => ({
        ...error,
        severity: "error",
      })),
    { delay: 300 },
  ),
  lintGutter(),
];

const PHRASES = {
  next: "Next",
  previous: "Previous",
  all: "Select all",
  "match case": "Match case",
  regexp: "Regular expression",
  "by word": "Whole words",
  replace: "Replace",
  "replace all": "Replace all",
  close: "Close Find",
};

const CONTROL = {
  height: "var(--control)",
  borderRadius: "var(--radius-md)",
  border: "1px solid var(--control-border)",
  background: "var(--card)",
  color: "var(--foreground)",
  font: "inherit",
};
const FOCUS = { outline: "2px solid var(--ring)", outlineOffset: "-1px" };

// the size of the text is the parent's, and --control the height of a control
const theme = EditorView.theme({
  "&": {
    height: "100%",
    borderRadius: "var(--radius-md)",
    border: "1px solid var(--control-border)",
    backgroundColor: "var(--card)",
    color: "var(--foreground)",
  },
  "&.cm-focused": FOCUS,
  ".cm-scroller": { fontFamily: "inherit", lineHeight: "1.625" },
  ".cm-content": { padding: "8px 0", caretColor: "var(--foreground)" },
  ".cm-line": { padding: "0 10px" },
  ".cm-gutters": {
    backgroundColor: "transparent",
    color: "var(--muted-foreground)",
    border: "none",
  },
  ".cm-panels": {
    backgroundColor: "var(--background)",
    color: "var(--foreground)",
    borderRadius: "var(--radius-md) var(--radius-md) 0 0",
  },
  ".cm-panels-top": { borderBottom: "1px solid var(--border)" },
  ".cm-panel.cm-search": {
    display: "flex",
    flexWrap: "wrap",
    alignItems: "center",
    gap: "6px",
    padding: "6px calc(var(--control) + 10px) 6px 6px",
    "& input, & button, & label": { margin: "0" },
    "& br": { display: "none" },
    "& label": {
      display: "inline-flex",
      alignItems: "center",
      gap: "6px",
      minHeight: "var(--control)",
      fontSize: "inherit",
    },
    "& input[type=checkbox]": {
      width: "16px",
      height: "16px",
      margin: "0",
      accentColor: "var(--primary)",
    },
    "& .cm-textfield": {
      ...CONTROL,
      flex: "1 1 180px",
      minWidth: "0",
      maxWidth: "360px",
      padding: "0 8px",
    },
    "& .cm-button": { ...CONTROL, padding: "0 10px", backgroundImage: "none" },
    "& .cm-button:hover": { backgroundColor: "var(--muted)" },
    "& [name=close]": {
      ...CONTROL,
      top: "6px",
      right: "6px",
      width: "var(--control)",
      borderColor: "transparent",
      background: "none",
      cursor: "pointer",
    },
    "& input:focus-visible, & button:focus-visible": FOCUS,
  },
  "&:not([data-find=replace]) .cm-search": {
    "& [name=replace], & [name=replaceAll]": { display: "none" },
  },
  ".cm-searchMatch": {
    backgroundColor: "color-mix(in srgb, var(--warn) 30%, transparent)",
  },
  ".cm-searchMatch-selected": { outline: "2px solid var(--warn)" },
  ".cm-tooltip": {
    border: "1px solid var(--border)",
    borderRadius: "var(--radius-md)",
    backgroundColor: "var(--popover)",
    color: "var(--popover-foreground)",
    overflow: "hidden",
  },
  ".cm-tooltip.cm-tooltip-autocomplete > ul": {
    minWidth: "160px",
    maxHeight: "min(16em, 40vh)",
    fontFamily: "var(--font-mono, monospace)",
    "& > li": {
      display: "flex",
      alignItems: "center",
      minHeight: "var(--control)",
      padding: "0 10px",
    },
  },
  ".cm-tooltip-autocomplete ul li[aria-selected]": {
    backgroundColor: "var(--accent)",
    color: "var(--accent-foreground)",
  },
  ".cm-completionMatchedText": { textDecoration: "none", fontWeight: "600" },
});

export function createEditor({
  parent,
  label,
  text,
  kind,
  selection,
  macros,
  onChange,
  onStatus,
}: EditorOptions): TextEditor {
  const findMode = new Compartment();
  const asFinding = (what: Finding) =>
    EditorView.editorAttributes.of({ "data-find": what });

  let status: EditorStatus = { canUndo: false, canRedo: false, finding: null };
  let mode: Finding = "find";
  const report = (state: EditorState) => {
    const now: EditorStatus = {
      canUndo: undoDepth(state) > 0,
      canRedo: redoDepth(state) > 0,
      finding: searchPanelOpen(state) ? mode : null,
    };
    if (
      now.canUndo !== status.canUndo ||
      now.canRedo !== status.canRedo ||
      now.finding !== status.finding
    ) {
      status = now;
      onStatus(now);
    }
  };

  const find = (what: Finding | null): boolean => {
    if (what === null) {
      closeSearchPanel(view);
      return true;
    }
    mode = what;
    view.dispatch({ effects: findMode.reconfigure(asFinding(what)) });
    return openSearchPanel(view);
  };

  const max = text.length;
  const anchor = Math.min(selection.from, max);
  const view: EditorView = new EditorView({
    parent,
    state: EditorState.create({
      doc: text,
      selection: { anchor, head: Math.min(selection.to, max) },
      extensions: [
        findMode.of(asFinding(mode)),
        history(),
        search({ top: true }),
        EditorState.phrases.of(PHRASES),
        EditorView.lineWrapping,
        closeBrackets(),
        // a tab stop for the dialog too, which looks for the attribute
        EditorView.contentAttributes.of({ "aria-label": label, tabindex: "0" }),
        kind === "json" ? data : prose(macros),
        keymap.of([
          { key: "Mod-f", run: () => find("find"), scope: "editor search-panel" },
          {
            key: "Mod-g",
            run: findNext,
            shift: findPrevious,
            scope: "editor search-panel",
            preventDefault: true,
          },
          ...closeBracketsKeymap,
          ...historyKeymap,
          ...standardKeymap,
        ]),
        theme,
        EditorView.updateListener.of((update) => {
          if (update.docChanged) {
            onChange(update.state.doc.toString());
          }
          report(update.state);
        }),
      ],
    }),
    scrollTo: EditorView.scrollIntoView(anchor, { y: "center" }),
  });

  // made lower by a phone's keyboard or the macros, it keeps the line being
  // typed in view, if that was in view
  let height = view.scrollDOM.clientHeight;
  const resized = new ResizeObserver(() => {
    const before = height;
    height = view.scrollDOM.clientHeight;
    const { head } = view.state.selection.main;
    const cursor = height < before && view.hasFocus ? view.coordsAtPos(head) : null;
    const top = view.scrollDOM.getBoundingClientRect().top;
    if (cursor && cursor.bottom > top && cursor.top < top + before) {
      view.dispatch({ effects: EditorView.scrollIntoView(head, { yMargin: 8 }) });
    }
  });
  resized.observe(view.scrollDOM);

  return {
    focus: () => view.focus(),
    undo: () => undo(view),
    redo: () => redo(view),
    find,
    insertMacro(name) {
      const { from, to } = view.state.selection.main;
      if (from === to && view.state.sliceDoc(Math.max(0, from - 2), from) === "{{") {
        finishMacro(view, name, from - 2, to);
      } else {
        const insert = macroText(name);
        view.dispatch({
          changes: { from, to, insert },
          selection: { anchor: from + insert.length },
          scrollIntoView: true,
          userEvent: "input",
          annotations: isolateHistory.of("full"),
        });
      }
      view.focus();
    },
    insertPicture(picture) {
      const { from, to } = view.state.selection.main;
      const text = view.state.doc.toString();
      const { cursor, ...changes } = pictureInsertion(text, from, to, picture);
      view.dispatch({
        changes,
        selection: { anchor: cursor },
        scrollIntoView: true,
        userEvent: "input",
        annotations: isolateHistory.of("full"),
      });
    },
    setText(changed) {
      const changes = textChanges(view.state.doc.toString(), changed);
      if (changes.length > 0) {
        view.dispatch({ changes, annotations: isolateHistory.of("full") });
      }
    },
    escape() {
      if (completionStatus(view.state) === "active") {
        return closeCompletion(view);
      }
      return closeSearchPanel(view);
    },
    destroy() {
      resized.disconnect();
      view.destroy();
    },
  };
}

import { Maximize2, Redo2, Undo2 } from "lucide-react";
import {
  type ComponentProps,
  type FocusEvent,
  type ReactNode,
  type RefObject,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog";
import { useRested } from "@/lib/rested";
import { cn } from "@/lib/utils";
import { useWide } from "@/lib/wide";
import type { EditorStatus, Finding, TextEditor, TextKind } from "./codeMirror";
import { loadEditor } from "./load";
import { MacroDialog } from "./MacroDialog";
import { FIXED_MACROS, macroText, useOwnMacros } from "./macros";

interface Selection {
  from: number;
  to: number;
}

/**
 * What a plain field needs so that its text can be opened large. While it is,
 * the field keeps showing the text it had: nobody sees it, and laying out a
 * long text again for each character typed would hold up the typing.
 */
export function useLargeEditor(value: string) {
  const [kept, setKept] = useState<string | null>(null);
  const selection = useRef<Selection | null>(null);
  return {
    /** what the plain field shows */
    shown: kept ?? value,
    onBlur: ({ currentTarget: field }: FocusEvent<HTMLTextAreaElement>) => {
      selection.current = { from: field.selectionStart, to: field.selectionEnd };
    },
    /** for LargeEditor */
    large: {
      text: value,
      open: kept !== null,
      onOpenChange: (open: boolean) => setKept(open ? value : null),
      selection,
    },
  };
}

type Large = ReturnType<typeof useLargeEditor>["large"];

/** What a dialog that chooses a picture for a text is given. */
export interface PicturePicking {
  /** takes the picture as the text shall name it */
  onInsert(picture: string): void;
  onClose(): void;
  /** called once it is closed */
  returnFocus(): void;
}

interface LargeEditorProps extends Large {
  /** what the text is called */
  name: string;
  onChange(text: string): void;
  kind: TextKind;
  /** what is wrong with the text, said below it */
  problem?: string | null;
  /** draws the preview; without it there is none */
  preview?(text: string): ReactNode;
  /** draws the dialog that chooses a picture; without it none can be put in */
  pickPicture?(picking: PicturePicking): ReactNode;
}

const LENGTH = new Intl.NumberFormat("en");

const TOOL = "h-10 border-control-border px-2.5 md:h-7 md:text-xs";

/** Not `disabled`: the focus would be lost with the last thing to undo. */
function Tool({
  off = false,
  onClick,
  ...props
}: ComponentProps<typeof Button> & { off?: boolean; onClick(): void }) {
  return (
    <Button
      type="button"
      variant="outline"
      aria-disabled={off || undefined}
      onClick={() => off || onClick()}
      className={cn(
        TOOL,
        "aria-disabled:cursor-default aria-disabled:opacity-50 aria-expanded:bg-accent aria-expanded:text-accent-foreground aria-pressed:bg-accent aria-pressed:text-accent-foreground dark:aria-expanded:bg-accent dark:aria-pressed:bg-accent",
      )}
      {...props}
    />
  );
}

/**
 * On a phone the keyboard covers the page without making it smaller: the
 * dialog takes the part that is seen, so that its toolbar and the line being
 * typed stay in it.
 */
function useSeenPart(dialog: HTMLElement | null) {
  useEffect(() => {
    const seen = window.visualViewport;
    if (!seen || !dialog) {
      return;
    }
    const follow = () => {
      // zoomed in, a part of the dialog is what one wants to see
      const zoomed = Math.abs(seen.scale - 1) > 0.01;
      dialog.style.setProperty("--seen-top", zoomed ? "0px" : `${seen.offsetTop}px`);
      dialog.style.setProperty("--seen-height", zoomed ? "100dvh" : `${seen.height}px`);
    };
    follow();
    seen.addEventListener("resize", follow);
    seen.addEventListener("scroll", follow);
    return () => {
      seen.removeEventListener("resize", follow);
      seen.removeEventListener("scroll", follow);
    };
  }, [dialog]);
}

const NOTHING: EditorStatus = { canUndo: false, canRedo: false, finding: null };

/** The text in CodeMirror, once that is loaded. */
function useEditor(
  parent: RefObject<HTMLElement | null>,
  {
    name,
    text,
    kind,
    selection,
    macros,
    onChange,
  }: Pick<LargeEditorProps, "name" | "text" | "kind" | "selection" | "onChange"> & {
    macros: readonly string[];
  },
) {
  const [editor, setEditor] = useState<TextEditor | null>(null);
  const [status, setStatus] = useState(NOTHING);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const latest = useRef({ text, macros, onChange });
  useEffect(() => {
    latest.current = { text, macros, onChange };
  });
  // the text as the editor has it: any other one was changed outside, and
  // would be overwritten by the next key. In step with each drawing of the
  // page, so that what was just typed is never taken for an older text.
  const own = useRef(text);
  useLayoutEffect(() => {
    if (editor && text !== own.current) {
      own.current = text;
      editor.setText(text);
    }
  }, [editor, text]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: made once, and again only when asked
  useEffect(() => {
    let gone = false;
    let made: TextEditor | null = null;
    loadEditor()
      .then(({ createEditor }) => {
        if (gone || !parent.current) {
          return;
        }
        const end = latest.current.text.length;
        own.current = latest.current.text;
        made = createEditor({
          parent: parent.current,
          label: name,
          text: latest.current.text,
          kind,
          selection: selection.current ?? { from: end, to: end },
          macros: () => latest.current.macros,
          onChange: (typed) => {
            own.current = typed;
            latest.current.onChange(typed);
          },
          onStatus: setStatus,
        });
        setEditor(made);
        made.focus();
      })
      .catch(() => {
        if (!gone) {
          setFailed(true);
        }
      });
    return () => {
      gone = true;
      made?.destroy();
      setEditor(null);
      setStatus(NOTHING);
    };
  }, [attempt]);
  return {
    editor,
    status,
    failed,
    retry: () => {
      setFailed(false);
      setAttempt((count) => count + 1);
    },
  };
}

function EditorDialog({
  name,
  text,
  kind,
  onOpenChange,
  selection,
  onChange,
  problem = null,
  preview,
  pickPicture,
  returnFocus,
}: LargeEditorProps & { returnFocus(): void }) {
  const id = useId();
  // not there at first: a portal puts it in the page
  const [dialog, setDialog] = useState<HTMLDivElement | null>(null);
  const parent = useRef<HTMLDivElement>(null);
  const [own] = useOwnMacros();
  const macros = [...FIXED_MACROS, ...own];
  const { editor, status, failed, retry } = useEditor(parent, {
    name,
    text,
    kind,
    selection,
    macros,
    onChange,
  });
  const [strip, setStrip] = useState(false);
  const [previewed, setPreviewed] = useState(false);
  const [picking, setPicking] = useState(false);
  const wide = useWide();
  const rested = useRested(text);
  const restedProblem = useRested(problem);
  useSeenPart(dialog);

  // Find opens by its keys too: never together with the macros
  if (strip && status.finding) {
    setStrip(false);
  }
  /** Where there is no room for both, the text comes back in the preview's place. */
  const showText = () => wide || setPreviewed(false);
  const covered = previewed && !wide;

  const find = (what: Finding) => {
    showText();
    if (status.finding === what) {
      editor?.find(null);
      editor?.focus();
    } else {
      editor?.find(what);
    }
  };

  return (
    <DialogContent
      ref={setDialog}
      showCloseButton={false}
      onOpenAutoFocus={(event) => {
        // the text has it once it is there
        event.preventDefault();
        dialog?.focus();
      }}
      onCloseAutoFocus={(event) => {
        event.preventDefault();
        returnFocus();
      }}
      onEscapeKeyDown={(event) => {
        // the one place for Escape: here before any other key handler
        event.preventDefault();
        if (event.isComposing || editor?.escape()) {
          return;
        }
        if (strip) {
          setStrip(false);
          editor?.focus();
        } else {
          onOpenChange(false);
        }
      }}
      className="top-[var(--seen-top,0px)] left-0 flex h-[var(--seen-height,100dvh)] max-w-none translate-none flex-col gap-2 overflow-hidden rounded-none border-0 p-2 data-[state=closed]:zoom-out-100 data-[state=open]:zoom-in-100 sm:max-w-none md:top-3 md:left-3 md:h-[calc(100dvh-1.5rem)] md:w-[calc(100%-1.5rem)] md:rounded-lg md:border md:p-3"
    >
      <div className="flex items-center gap-x-3">
        <DialogTitle className="min-w-0 truncate text-base leading-normal">
          {name}
        </DialogTitle>
        <DialogDescription className="shrink-0 text-xs">
          {LENGTH.format(text.length)} characters
        </DialogDescription>
        <Button
          type="button"
          variant="outline"
          className={cn(TOOL, "ml-auto")}
          onClick={() => onOpenChange(false)}
        >
          Back to the field
        </Button>
      </div>
      {failed ? (
        <div role="alert" className="flex flex-col items-start gap-2 text-sm">
          <p>The large editor could not be loaded. The normal field still works.</p>
          <Button type="button" variant="outline" className={TOOL} onClick={retry}>
            Try again
          </Button>
        </div>
      ) : (
        <>
          <div
            role="toolbar"
            aria-label="Editing"
            // the text keeps the focus, and a phone its keyboard
            onMouseDown={(event) => event.preventDefault()}
            className="flex flex-wrap gap-1.5"
          >
            {kind === "text" ? (
              <Tool
                off={!editor}
                aria-expanded={strip}
                aria-controls={`${id}-macros`}
                onClick={() => {
                  showText();
                  editor?.find(null);
                  setStrip(!strip);
                }}
              >
                Insert macro
              </Tool>
            ) : null}
            {pickPicture && !covered ? (
              <Tool
                off={!editor}
                aria-haspopup="dialog"
                onClick={() => setPicking(true)}
              >
                Insert picture…
              </Tool>
            ) : null}
            <Tool
              off={!editor}
              aria-pressed={status.finding === "find"}
              onClick={() => find("find")}
            >
              Find
            </Tool>
            <Tool
              off={!editor}
              aria-pressed={status.finding === "replace"}
              onClick={() => find("replace")}
            >
              Find and replace
            </Tool>
            {preview ? (
              <Tool
                off={!editor}
                aria-pressed={previewed}
                onClick={() => {
                  if (!previewed && !wide) {
                    // it takes the text's place, and its panels'
                    setStrip(false);
                    editor?.find(null);
                    if (parent.current?.contains(document.activeElement)) {
                      dialog?.focus();
                    }
                  }
                  setPreviewed(!previewed);
                }}
              >
                Preview
              </Tool>
            ) : null}
            <Tool
              off={!status.canUndo}
              aria-label="Undo"
              title="Undo"
              onClick={() => editor?.undo()}
            >
              <Undo2 aria-hidden />
            </Tool>
            <Tool
              off={!status.canRedo}
              aria-label="Redo"
              title="Redo"
              onClick={() => editor?.redo()}
            >
              <Redo2 aria-hidden />
            </Tool>
          </div>
          {strip ? (
            // biome-ignore lint/a11y/useSemanticElements: a group of buttons, not a form's fieldset
            <div
              id={`${id}-macros`}
              role="group"
              aria-label="Macros"
              className="flex max-h-[40%] shrink-0 flex-wrap gap-1.5 overflow-y-auto border-border border-t pt-2"
            >
              {macros.map((macro) => (
                <Button
                  key={macro}
                  type="button"
                  variant="outline"
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => editor?.insertMacro(macro)}
                  className={cn(
                    TOOL,
                    "wrap-anywhere h-auto min-h-10 max-w-full shrink py-1 whitespace-normal text-left font-mono font-normal md:h-auto md:min-h-7",
                  )}
                >
                  {macroText(macro)}
                </Button>
              ))}
              <MacroDialog label="Add your own…" className={TOOL} />
            </div>
          ) : null}
          <div
            className={cn(
              "grid min-h-0 flex-1 gap-3",
              previewed && wide && "grid-cols-2",
            )}
          >
            <div
              ref={parent}
              aria-busy={!editor}
              className={cn(
                "scheme-light dark:scheme-dark h-full min-h-0 min-w-0 text-base [--control:2.5rem] md:text-sm md:[--control:1.75rem]",
                kind === "json" && "font-mono",
                // hidden, not taken away: what can be undone is in it
                covered && "hidden",
              )}
            >
              {editor ? null : (
                <p className="text-muted-foreground text-sm">Loading the editor…</p>
              )}
            </div>
            {previewed ? (
              <section
                aria-label={`Preview of ${name}`}
                // biome-ignore lint/a11y/noNoninteractiveTabindex: scrolled with the keyboard
                tabIndex={0}
                className="min-h-0 min-w-0 overflow-auto rounded-md border border-border px-3 py-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                {preview?.(rested)}
              </section>
            ) : null}
          </div>
          <p role="status" className="text-destructive text-xs empty:hidden">
            {restedProblem}
          </p>
          {picking
            ? pickPicture?.({
                onInsert: (picture) => editor?.insertPicture(picture),
                onClose: () => setPicking(false),
                returnFocus: () => editor?.focus(),
              })
            : null}
        </>
      )}
    </DialogContent>
  );
}

/**
 * The button that opens a text large, and the dialog it opens. It knows a
 * name, a text and where to send what is typed, and nothing of cards.
 */
export function LargeEditor(props: LargeEditorProps) {
  const { name, open, onOpenChange } = props;
  const button = useRef<HTMLButtonElement>(null);
  const label = `Open ${name} in the large editor`;
  return (
    <>
      <Button
        ref={button}
        type="button"
        variant="ghost"
        aria-label={label}
        title={label}
        aria-haspopup="dialog"
        className="size-10 p-0 text-muted-foreground md:size-[26px]"
        onClick={() => onOpenChange(true)}
      >
        <Maximize2 aria-hidden className="size-3.5" />
      </Button>
      {open ? (
        <Dialog open onOpenChange={onOpenChange}>
          <EditorDialog {...props} returnFocus={() => button.current?.focus()} />
        </Dialog>
      ) : null}
    </>
  );
}

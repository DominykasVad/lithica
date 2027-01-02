import { Link } from "@tanstack/react-router";
import {
  createContext,
  memo,
  type ReactNode,
  useContext,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import { Button } from "@/components/ui/button";
import { LargeEditor, type PicturePicking, useLargeEditor } from "@/editor/LargeEditor";
import { useRested } from "@/lib/rested";
import { cn } from "@/lib/utils";
import { useWide } from "@/lib/wide";
import { CardText } from "@/text/CardText";
import { pictureInsertion } from "@/text/insertPicture";
import { linkedImageCount } from "@/text/styled";
import { Dialogues } from "./CardViewer";
import { InsertPicture, usePictureTarget } from "./InsertPicture";

export type TextView = "write" | "both" | "preview";

const VIEWS: readonly { id: TextView; label: string }[] = [
  { id: "write", label: "Write" },
  { id: "both", label: "Side by side" },
  { id: "preview", label: "Preview" },
];

/** How texts are shown: as chosen, but not side by side where there is no room. */
export function useTextView(): {
  view: TextView;
  views: typeof VIEWS;
  setView(view: TextView): void;
} {
  const wide = useWide();
  const [chosen, setView] = useState<TextView>("both");
  return {
    view: wide || chosen !== "both" ? chosen : "write",
    views: wide ? VIEWS : VIEWS.filter((one) => one.id !== "both"),
    setView,
  };
}

const TextViewContext = createContext<TextView>("both");
export const TextViewProvider = TextViewContext;
/** How the texts around here are shown. */
export const useShownView = () => useContext(TextViewContext);

export function TextViewSwitch({
  view,
  views,
  setView,
}: ReturnType<typeof useTextView>) {
  return (
    // biome-ignore lint/a11y/useSemanticElements: a group of toggle buttons, not a form's fieldset
    <div
      role="group"
      aria-label="Text and preview"
      className="inline-flex overflow-hidden rounded-md border border-control-border"
    >
      {views.map((one, i) => (
        <button
          key={one.id}
          type="button"
          aria-pressed={view === one.id}
          onClick={() => setView(one.id)}
          className={cn(
            "min-h-10 px-2.5 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset md:h-6 md:min-h-0 md:text-xs",
            i > 0 && "border-control-border border-l",
            view === one.id
              ? "bg-primary font-semibold text-primary-foreground"
              : "bg-card text-foreground hover:bg-muted",
          )}
        >
          {one.label}
        </button>
      ))}
    </div>
  );
}

const Preview = memo(function Preview({
  text,
  dialogues,
}: {
  text: string;
  dialogues: boolean;
}) {
  if (!text.trim()) {
    return <p className="text-muted-foreground">Nothing to preview.</p>;
  }
  return dialogues ? (
    <Dialogues text={text} />
  ) : (
    <CardText
      text={text}
      className="text-base leading-relaxed md:text-sm md:leading-relaxed"
    />
  );
});

const OutsidePicturesContext = createContext(false);
/** Whether the page has an Image links tab for the pictures below its texts. */
export const OutsidePicturesProvider = OutsidePicturesContext;

/** How many outside pictures a text names, and the way to their tab. */
const OutsidePictures = memo(function OutsidePictures({ text }: { text: string }) {
  const count = useMemo(() => linkedImageCount(text), [text]);
  if (count === 0) {
    return null;
  }
  return (
    <p className="flex flex-wrap items-center gap-x-2 text-muted-foreground text-xs">
      {count === 1
        ? "1 outside picture in this text"
        : `${count} outside pictures in this text`}
      <Link
        from="/posts/$id/edit"
        to="/posts/$id/edit"
        search={(now) => ({ ...now, tab: "image-links" })}
        replace
        resetScroll={false}
        className="inline-flex min-h-10 items-center text-link underline-offset-4 hover:underline md:min-h-0"
      >
        Image links
      </Link>
    </p>
  );
});

const HEIGHTS = {
  tall: "h-[60vh] min-h-60",
  short: "h-[30vh] min-h-40",
} as const;

/** A text of the card beside its preview, or one of the two. */
export function TextEdit({
  label,
  value,
  onChange,
  height = "tall",
  dialogues = false,
  focus = false,
  action,
}: {
  label: string;
  value: string;
  onChange(value: string): void;
  height?: keyof typeof HEIGHTS;
  /** example messages: previewed dialogue by dialogue */
  dialogues?: boolean;
  /** start with the focus in the text */
  focus?: boolean;
  /** beside the label */
  action?: ReactNode;
}) {
  const id = useId();
  const view = useContext(TextViewContext);
  const { shown, onBlur, large } = useLargeEditor(value);
  const target = usePictureTarget();
  const [picking, setPicking] = useState(false);
  const rested = useRested(shown);
  const hasTab = useContext(OutsidePicturesContext);
  const field = useRef<HTMLTextAreaElement>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: only as it opens
  useEffect(() => {
    if (focus) {
      field.current?.focus();
    }
  }, []);

  const insertButton = useRef<HTMLButtonElement>(null);
  // where the cursor goes once the dialog is closed; null: nothing was put in
  const cursor = useRef<number | null>(null);
  const insert = (picture: string) => {
    const end = value.length;
    const { from, to } = large.selection.current ?? { from: end, to: end };
    const change = pictureInsertion(value, from, to, picture);
    onChange(value.slice(0, change.from) + change.insert + value.slice(change.to));
    cursor.current = change.cursor;
  };
  const returnFocus = () => {
    if (cursor.current === null) {
      insertButton.current?.focus();
      return;
    }
    // first the cursor: a browser scrolls to it as the focus comes
    field.current?.setSelectionRange(cursor.current, cursor.current);
    field.current?.focus();
    cursor.current = null;
  };
  return (
    <section aria-label={label} className="flex min-w-0 flex-col gap-1.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 flex-wrap items-center gap-1">
          {view === "preview" ? (
            <h3 className="font-semibold text-sm">{label}</h3>
          ) : (
            <label htmlFor={id} className="font-semibold text-sm">
              {label}
            </label>
          )}
          <LargeEditor
            {...large}
            name={label}
            kind="text"
            onChange={onChange}
            preview={(text) => <Preview text={text} dialogues={dialogues} />}
            pickPicture={
              target
                ? (one: PicturePicking) => <InsertPicture target={target} {...one} />
                : undefined
            }
          />
          {target && view !== "preview" ? (
            <Button
              ref={insertButton}
              type="button"
              variant="outline"
              aria-haspopup="dialog"
              className="h-10 border-control-border px-2.5 md:h-[26px] md:text-xs"
              onClick={() => setPicking(true)}
            >
              Insert picture…
            </Button>
          ) : null}
        </div>
        {action}
      </div>
      <div className={cn("grid gap-3", view === "both" && "grid-cols-2")}>
        {view === "preview" ? null : (
          <textarea
            ref={field}
            id={id}
            value={shown}
            onBlur={onBlur}
            onChange={(event) => onChange(event.target.value)}
            className={cn(
              "w-full min-w-0 resize-y rounded-md border border-control-border bg-card px-2.5 py-2 text-base text-foreground leading-relaxed outline-none focus-visible:ring-2 focus-visible:ring-ring md:text-sm",
              HEIGHTS[height],
            )}
          />
        )}
        {view === "write" ? null : (
          <section
            aria-label={`Preview of ${label}`}
            // biome-ignore lint/a11y/noNoninteractiveTabindex: scrolled with the keyboard
            tabIndex={0}
            className={cn(
              "min-w-0 overflow-auto rounded-md border border-border px-3 py-2 outline-none focus-visible:ring-2 focus-visible:ring-ring",
              view === "both" ? HEIGHTS[height] : "min-h-40",
            )}
          >
            <Preview text={rested} dialogues={dialogues} />
          </section>
        )}
      </div>
      {hasTab && view !== "preview" ? <OutsidePictures text={rested} /> : null}
      {target && picking ? (
        <InsertPicture
          target={target}
          onInsert={insert}
          onClose={() => setPicking(false)}
          returnFocus={returnFocus}
        />
      ) : null}
    </section>
  );
}

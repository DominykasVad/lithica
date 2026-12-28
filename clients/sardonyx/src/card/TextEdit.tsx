import {
  createContext,
  memo,
  type ReactNode,
  startTransition,
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { cn } from "@/lib/utils";
import { CardText } from "@/text/CardText";
import { Dialogues } from "./CardViewer";

/** The preview follows once typing rests this long. */
export const PREVIEW_MS = 300;

/** The value once it has rested, taken without holding up the typing. */
export function useRested<T>(value: T): T {
  const [rested, setRested] = useState(value);
  useEffect(() => {
    const timer = setTimeout(
      () => startTransition(() => setRested(() => value)),
      PREVIEW_MS,
    );
    return () => clearTimeout(timer);
  }, [value]);
  return rested;
}

export type TextView = "write" | "both" | "preview";

const VIEWS: readonly { id: TextView; label: string }[] = [
  { id: "write", label: "Write" },
  { id: "both", label: "Side by side" },
  { id: "preview", label: "Preview" },
];

// Tailwind's lg: from here on there is room for the two side by side
const WIDE = "(min-width: 64rem)";
const hasMedia = typeof matchMedia === "function";

function useWide(): boolean {
  return useSyncExternalStore(
    (changed) => {
      if (!hasMedia) {
        return () => {};
      }
      const media = matchMedia(WIDE);
      media.addEventListener("change", changed);
      return () => media.removeEventListener("change", changed);
    },
    () => !hasMedia || matchMedia(WIDE).matches,
  );
}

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
  const rested = useRested(value);
  const field = useRef<HTMLTextAreaElement>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: only as it opens
  useEffect(() => {
    if (focus) {
      field.current?.focus();
    }
  }, []);
  return (
    <section aria-label={label} className="flex min-w-0 flex-col gap-1.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        {view === "preview" ? (
          <h3 className="font-semibold text-sm">{label}</h3>
        ) : (
          <label htmlFor={id} className="font-semibold text-sm">
            {label}
          </label>
        )}
        {action}
      </div>
      <div className={cn("grid gap-3", view === "both" && "grid-cols-2")}>
        {view === "preview" ? null : (
          <textarea
            ref={field}
            id={id}
            value={value}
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
    </section>
  );
}

import { defaultRangeExtractor, useWindowVirtualizer } from "@tanstack/react-virtual";
import {
  type ReactNode,
  type RefObject,
  useCallback,
  useDeferredValue,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { cn } from "@/lib/utils";
import { KINDS, type Kind, type PostSearch } from "@/post/search";
import { formatNumber, isKind, type Numbered } from "./lorebook";

// how long typing in the filter rests before the URL says it
const WRITE_MS = 300;
// a closed entry's height, until it is measured (30 px from md up, ~56 px below md)
const ROW_ESTIMATE_DESKTOP = 30;
const ROW_ESTIMATE_MOBILE = 56;

const KIND_LABELS: Record<Kind, string> = {
  all: "All",
  constant: "Always active",
  selective: "Selective",
  disabled: "Disabled",
};

/** An entry with the text the filter looks in. */
export interface Indexed extends Numbered {
  text: string;
}

type FilterSearch = Pick<PostSearch, "filter" | "kind">;

/**
 * The filter of a list of entries, kept in the URL: `write` puts it there
 * and has to stay the same function while the URL does.
 */
export function useEntryFilter(
  search: FilterSearch,
  write: (part: FilterSearch) => void,
) {
  // what is typed; the list follows it as soon as it can, the URL once
  // typing rests
  const inUrl = search.filter ?? "";
  const [typed, setTyped] = useState(inUrl);
  // the filter this page last wrote into the URL
  const written = useRef<string | null>(null);
  const [seen, setSeen] = useState(inUrl);
  if (inUrl !== seen) {
    setSeen(inUrl);
    if (inUrl !== written.current) {
      // the URL changed elsewhere (back, a link): show what it says
      setTyped(inUrl);
    }
  }
  const filter = useDeferredValue(typed);
  const kind: Kind = search.kind ?? "all";

  useEffect(() => {
    if (typed === inUrl) {
      return;
    }
    const timer = setTimeout(() => {
      written.current = typed;
      write({ filter: typed || undefined });
    }, WRITE_MS);
    return () => clearTimeout(timer);
  }, [typed, inUrl, write]);

  return {
    typed,
    setTyped,
    filter,
    kind,
    /** Show every entry. */
    clear: () => {
      setTyped("");
      written.current = "";
      write({ filter: undefined, kind: undefined });
    },
    setKind: (next: Kind) => write({ kind: next === "all" ? undefined : next }),
  };
}

/** The entries a filter leaves, and how many of each kind it would. */
export function filterEntries<One extends Indexed>(
  all: readonly One[],
  filter: string,
  kind: Kind,
): { shown: readonly One[]; counts: Record<Kind, number> } {
  const needle = filter.trim().toLowerCase();
  const matching = needle ? all.filter((one) => one.text.includes(needle)) : all;
  return {
    shown:
      kind === "all" ? matching : matching.filter((one) => isKind(one.entry, kind)),
    counts: Object.fromEntries(
      KINDS.map((one) => [
        one,
        matching.filter((entry) => isKind(entry.entry, one)).length,
      ]),
    ) as Record<Kind, number>,
  };
}

/** The field and the kinds that filter the entries. */
export function EntryFilter({
  typed,
  setTyped,
  kind,
  setKind,
  counts,
}: Pick<
  ReturnType<typeof useEntryFilter>,
  "typed" | "setTyped" | "kind" | "setKind"
> & { counts: Record<Kind, number> }) {
  return (
    <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1.5">
      <label htmlFor="lorebook-filter" className="sr-only">
        Filter entries by key, name, comment or content
      </label>
      <input
        id="lorebook-filter"
        type="search"
        placeholder="Filter by key or content"
        value={typed}
        onChange={(event) => setTyped(event.target.value)}
        className="h-10 min-w-0 flex-[1_1_260px] rounded-md border border-control-border bg-card px-2.5 text-base text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring md:h-7 md:text-xs"
      />
      {/* biome-ignore lint/a11y/useSemanticElements: a group of toggle buttons, not a form's fieldset */}
      <div
        role="group"
        aria-label="Show"
        className="inline-flex flex-wrap overflow-hidden rounded-md border border-control-border"
      >
        {KINDS.map((one, i) => (
          <button
            key={one}
            type="button"
            aria-pressed={kind === one}
            onClick={() => setKind(one)}
            className={cn(
              "min-h-10 cursor-pointer px-2.5 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset md:h-[26px] md:min-h-0 md:text-xs",
              i > 0 && "border-control-border border-l",
              kind === one
                ? "bg-primary font-semibold text-primary-foreground"
                : "bg-card text-foreground hover:bg-muted",
            )}
          >
            {KIND_LABELS[one]} {formatNumber(counts[one])}
          </button>
        ))}
      </div>
    </div>
  );
}

/**
 * A row of the list: measured when it is drawn (and watched, by the
 * list's ResizeObserver), and at once when its entry opens or closes, so
 * the rows below move before the next frame.
 */
function MeasuredRow({
  index,
  measure,
  resize,
  open,
  top,
  children,
}: {
  index: number;
  measure(node: Element | null): void;
  resize(index: number, size: number): void;
  open: boolean;
  top: number;
  children: ReactNode;
}) {
  const row = useRef<HTMLDivElement | null>(null);
  const attach = useCallback(
    (node: HTMLDivElement | null) => {
      row.current = node;
      measure(node);
    },
    [measure],
  );
  // when it opens or closes, not when it is drawn: the list has just
  // measured it then, and a second layout per new row slows scrolling
  const was = useRef(open);
  // biome-ignore lint/correctness/useExhaustiveDependencies: measured anew when it opens or closes
  useLayoutEffect(() => {
    if (was.current !== open && row.current) {
      resize(index, row.current.offsetHeight);
    }
    was.current = open;
  }, [open]);
  return (
    <div
      ref={attach}
      data-index={index}
      className="absolute top-0 left-0 w-full"
      style={{ transform: `translateY(${top}px)` }}
    >
      {children}
    </div>
  );
}

/** The entries as rows of the window, only those near the screen drawn. */
export function EntryList<One extends Indexed>({
  list,
  shown,
  keyOf,
  isOpen,
  kept = -1,
  empty = "No entry matches this filter.",
  children,
}: {
  list: RefObject<HTMLDivElement | null>;
  shown: readonly One[];
  /** tells the entries apart, whatever their places */
  keyOf(one: One): number;
  isOpen(one: One): boolean;
  /** the place in `shown` of one that stays drawn when it is scrolled away */
  kept?: number;
  /** said when none is shown */
  empty?: string;
  /** draws one entry */
  children(one: One): ReactNode;
}) {
  const [isMobile, setIsMobile] = useState(() => window.innerWidth < 768);
  useEffect(() => {
    const onResize = () => setIsMobile(window.innerWidth < 768);
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  const virtualizer = useWindowVirtualizer({
    count: shown.length,
    estimateSize: () => (isMobile ? ROW_ESTIMATE_MOBILE : ROW_ESTIMATE_DESKTOP),
    overscan: 6,
    scrollMargin: list.current?.offsetTop ?? 0,
    getItemKey: (i) => {
      const one = shown[i];
      return one ? keyOf(one) : i;
    },
    rangeExtractor: (range) => {
      const drawn = defaultRangeExtractor(range);
      return kept < 0 || drawn.includes(kept)
        ? drawn
        : [...drawn, kept].sort((a, b) => a - b);
    },
  });

  // biome-ignore lint/correctness/useExhaustiveDependencies: re-measure entries when crossing md
  useLayoutEffect(() => {
    virtualizer.measure();
  }, [virtualizer, isMobile]);

  const { scrollMargin } = virtualizer.options;
  return (
    <div
      ref={list}
      data-testid="lorebook-entries"
      className="relative border-border border-b"
      style={{
        height: Math.max(virtualizer.getTotalSize(), shown.length ? 0 : 48),
      }}
    >
      {shown.length === 0 ? (
        <p className="border-border border-t px-2 py-3 text-muted-foreground">
          {empty}
        </p>
      ) : null}
      {virtualizer.getVirtualItems().map((item) => {
        const one = shown[item.index];
        return one ? (
          <MeasuredRow
            key={item.key}
            index={item.index}
            measure={virtualizer.measureElement}
            resize={virtualizer.resizeItem}
            open={isOpen(one)}
            top={item.start - scrollMargin}
          >
            {children(one)}
          </MeasuredRow>
        ) : null;
      })}
    </div>
  );
}

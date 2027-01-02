import { Plus } from "lucide-react";
import { memo, type ReactNode, useMemo, useRef } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { imageHosts } from "@/text/styled";
import {
  type EntryDraft,
  entryFields,
  isEntry,
  listedEntry,
  neighbour,
  remembered,
  withFields,
} from "./bookEditing";
import { type Arrival, type EntryActions, EntryForm } from "./EntryForm";
import {
  EntryFilter,
  EntryList,
  filterEntries,
  type Indexed,
  type useEntryFilter,
} from "./EntryList";
import { EntryLine } from "./EntryRow";
import { entryTitle, formatNumber, modeOf, searchText } from "./lorebook";
import { ShortEntryForm } from "./ShortEntryForm";

const textOf = remembered((entry: EntryDraft) => searchText(listedEntry(entry)));

/** The hosts of the pictures and fonts in an entry's content. */
export const hostsOf = remembered((entry: EntryDraft) =>
  imageHosts([entryFields(entry).content]),
);

export interface Listed extends Indexed {
  draft: EntryDraft;
}

/** The entries as the lists show and filter them: without what is no entry. */
export const listedEntries = (entries: readonly EntryDraft[]): Listed[] =>
  entries.flatMap((draft, index) =>
    isEntry(draft)
      ? [{ index, draft, entry: listedEntry(draft), text: textOf(draft) }]
      : [],
  );

export const keyOfListed = ({ draft }: Listed) => draft.key;

/** The entry that is open, and how it came to be. */
export interface OpenEntry {
  key: number;
  arrival: Arrival | null;
}

interface RowProps {
  draft: EntryDraft;
  index: number;
  open: boolean;
  /** only for the open one, as the rest below */
  arrival: Arrival | null;
  filtered: boolean;
  canMoveUp: boolean;
  canMoveDown: boolean;
  onSettings?(key: number): void;
  actions: EntryActions;
  onOpen(open: OpenEntry | null): void;
}

/** An entry's line with its switch; open, its form is below. Drawn again only when it changes. */
const EditRow = memo(function EditRow({
  draft,
  index,
  open,
  arrival,
  filtered,
  canMoveUp,
  canMoveDown,
  onSettings,
  actions,
  onOpen,
}: RowProps) {
  const { key } = draft;
  const entry = listedEntry(draft);
  const numbered = { index, entry };
  const { enabled } = entryFields(draft);
  return (
    <div data-entry={index} className="scroll-mt-28 border-border border-t">
      <div className="flex items-start">
        <button
          type="button"
          aria-expanded={open}
          onClick={() => onOpen(open ? null : { key, arrival: "opened" })}
          className={cn(
            "flex min-h-11 min-w-0 flex-1 cursor-pointer flex-wrap items-center gap-x-2 gap-y-1 px-1.5 py-1.5 text-left hover:bg-muted/50 focus-visible:outline-2 focus-visible:outline-ring md:min-h-[30px] md:flex-nowrap md:py-1",
            !enabled && "opacity-70",
          )}
        >
          <EntryLine numbered={numbered} open={open} />
          <span className="ml-auto shrink-0 text-muted-foreground text-xs">
            {modeOf(entry)}
          </span>
        </button>
        <button
          type="button"
          role="switch"
          aria-checked={enabled}
          aria-label={`${entryTitle(numbered)} enabled`}
          onClick={() =>
            actions.change(key, (now) =>
              withFields(now, { enabled: !entryFields(now).enabled }),
            )
          }
          className="flex min-h-11 w-[72px] shrink-0 cursor-pointer items-center justify-end gap-1.5 px-1.5 text-xs focus-visible:outline-2 focus-visible:outline-ring md:min-h-[30px]"
        >
          <span aria-hidden>{enabled ? "On" : "Off"}</span>
          <span
            aria-hidden
            className={cn(
              "flex h-[18px] w-8 items-center rounded-full border p-px",
              enabled
                ? "justify-end border-primary bg-primary"
                : "justify-start border-control-border bg-secondary",
            )}
          >
            <span
              className={cn(
                "size-3.5 rounded-full",
                enabled ? "bg-primary-foreground" : "bg-muted-foreground",
              )}
            />
          </span>
        </button>
      </div>
      {!open ? null : onSettings ? (
        <ShortEntryForm
          entry={draft}
          actions={actions}
          arrival={arrival}
          onArrived={() => onOpen({ key, arrival: null })}
          onSettings={() => onSettings(key)}
        />
      ) : (
        <EntryForm
          entry={draft}
          actions={actions}
          canMoveUp={canMoveUp}
          canMoveDown={canMoveDown}
          filtered={filtered}
          arrival={arrival}
          onArrived={() => onOpen({ key, arrival: null })}
        />
      )}
    </div>
  );
});

/** The entries of the book: found as on its page, and each edited in place. */
export function EditEntries({
  entries,
  actions,
  open,
  onOpen,
  onAdd,
  entryFilter,
  onSettings,
  children,
}: {
  entries: readonly EntryDraft[];
  /** the same object each time, as `onOpen` the same function */
  actions: EntryActions;
  open: OpenEntry | null;
  onOpen(open: OpenEntry | null): void;
  onAdd(): void;
  entryFilter: ReturnType<typeof useEntryFilter>;
  /**
   * The open entry's form is the card editor's short one, and this leads to
   * the rest of it; the same function each time.
   */
  onSettings?(key: number): void;
  /** beside "Add entry" */
  children?: ReactNode;
}) {
  const { filter, kind } = entryFilter;
  const list = useRef<HTMLDivElement>(null);
  const all = useMemo(() => listedEntries(entries), [entries]);
  const openKey = open?.key ?? null;
  const { shown, counts } = useMemo(() => {
    const found = filterEntries(all, filter, kind);
    const one = all.find(({ draft }) => draft.key === openKey);
    if (!one || found.shown.includes(one)) {
      return found;
    }
    // what is being edited stays in the list until it is closed
    return {
      ...found,
      shown: [...found.shown, one].sort((a, b) => a.index - b.index),
    };
  }, [all, filter, kind, openKey]);
  const filtered = filter.trim() !== "" || kind !== "all";

  return (
    <div className="flex flex-col gap-2">
      <EntryFilter {...entryFilter} counts={counts} />
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-muted-foreground" aria-live="polite">
          Showing {formatNumber(shown.length)} of {formatNumber(all.length)} entries
        </p>
        <div className="flex flex-wrap items-center gap-1.5">
          {children}
          <Button
            type="button"
            variant="outline"
            onClick={onAdd}
            className="h-10 border-control-border px-2.5 md:h-7 md:text-xs"
          >
            <Plus aria-hidden className="size-3.5" />
            Add entry
          </Button>
        </div>
      </div>
      <EntryList
        list={list}
        shown={shown}
        keyOf={keyOfListed}
        isOpen={({ draft }) => draft.key === openKey}
        kept={shown.findIndex(({ draft }) => draft.key === openKey)}
        empty={all.length === 0 ? "This lorebook has no entries yet." : undefined}
      >
        {({ draft, index }) => {
          const isOpen = draft.key === openKey;
          return (
            <EditRow
              draft={draft}
              index={index}
              open={isOpen}
              arrival={isOpen ? (open?.arrival ?? null) : null}
              filtered={isOpen && filtered}
              canMoveUp={isOpen && neighbour(entries, draft.key, -1) !== null}
              canMoveDown={isOpen && neighbour(entries, draft.key, 1) !== null}
              onSettings={onSettings}
              actions={actions}
              onOpen={onOpen}
            />
          );
        }}
      </EntryList>
    </div>
  );
}

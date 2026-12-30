import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { HiddenText, useNsfwHidden } from "@/app/nsfw";
import { useDocumentTitle } from "@/app/title";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { cn } from "@/lib/utils";
import type { Post } from "@/post/queries";
import { type EntryDraft, entryFields, isLeftEmpty, listedEntry } from "./bookEditing";
import { keyOfListed, listedEntries } from "./EditEntries";
import {
  EntryFilter,
  EntryList,
  filterEntries,
  type useEntryFilter,
} from "./EntryList";
import { EntryLine } from "./EntryRow";
import { entriesText, entryTitle, formatNumber, modeOf } from "./lorebook";
import { SeparateDialog, type Separated } from "./SeparateDialog";

const BAR_BUTTON = "h-10 px-3 md:h-7 md:text-xs";

/** An entry's line with a checkbox, pressed anywhere. Drawn again only when it changes. */
const SelectRow = memo(function SelectRow({
  draft,
  index,
  selected,
  onSelect,
}: {
  draft: EntryDraft;
  index: number;
  selected: boolean;
  /** the same function each time */
  onSelect(key: number, selected: boolean): void;
}) {
  const entry = listedEntry(draft);
  const numbered = { index, entry };
  return (
    // biome-ignore lint/a11y/noLabelWithoutControl: the checkbox is in the line
    <label
      data-entry={index}
      className={cn(
        "flex min-h-11 cursor-pointer flex-wrap items-center gap-x-2 gap-y-1 border-border border-t px-1.5 py-1.5 hover:bg-muted/50 md:min-h-[30px] md:flex-nowrap md:py-1",
        selected && "bg-accent/60",
        !entryFields(draft).enabled && "opacity-70",
      )}
    >
      <EntryLine
        numbered={numbered}
        open={false}
        mark={
          <Checkbox
            aria-label={entryTitle(numbered)}
            checked={selected}
            onCheckedChange={(checked) => onSelect(draft.key, checked === true)}
          />
        }
      />
      <span className="ml-auto shrink-0 text-muted-foreground text-xs">
        {modeOf(entry)}
      </span>
    </label>
  );
});

/** Choosing entries of a lorebook, to move or copy them into a new one. */
export function SeparateEntries({
  id,
  name,
  post,
  version,
  entries,
  entryFilter,
  postFieldNames,
  onCancel,
  onSeparated,
  onLoadNewest,
  loading,
  loadError,
}: {
  id: number;
  name: string;
  post: Post;
  version: number;
  /** as the document has them: nothing in them is unsaved */
  entries: readonly EntryDraft[];
  entryFilter: ReturnType<typeof useEntryFilter>;
  postFieldNames: string;
  onCancel(): void;
  /** the dialog is closed, and something was written */
  onSeparated(done: Separated): void;
  /** The lorebook was changed meanwhile: leave for its newest version. */
  onLoadNewest(): void;
  loading: boolean;
  loadError: unknown;
}) {
  const { filter, kind } = entryFilter;
  const { hidden, reveal } = useNsfwHidden(post);
  const [selected, setSelected] = useState<ReadonlySet<number>>(new Set());
  const [move, setMove] = useState<boolean | null>(null);
  // the button that opened the dialog
  const opener = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const title = `Separate entries of ${name}`;
  useDocumentTitle(title);
  useEffect(() => heading.current?.focus(), []);

  const all = useMemo(
    () => listedEntries(entries).filter(({ draft }) => !isLeftEmpty(draft)),
    [entries],
  );
  const { shown, counts } = useMemo(
    () => filterEntries(all, filter, kind),
    [all, filter, kind],
  );
  const select = useCallback(
    (key: number, one: boolean) =>
      setSelected((now) => {
        const next = new Set(now);
        if (one) {
          next.add(key);
        } else {
          next.delete(key);
        }
        return next;
      }),
    [],
  );
  const allShown =
    shown.length > 0 && shown.every(({ draft }) => selected.has(draft.key));
  const selectShown = () =>
    setSelected((now) => {
      const keys = shown.map(keyOfListed);
      if (!allShown) {
        return new Set([...now, ...keys]);
      }
      const gone = new Set(keys);
      return new Set([...now].filter((key) => !gone.has(key)));
    });

  const open = (button: HTMLButtonElement, moving: boolean) => {
    opener.current = button;
    setMove(moving);
  };
  const choosing = move === null;
  useEffect(() => {
    if (!choosing) {
      return;
    }
    const onKey = (event: KeyboardEvent) => {
      // one that closed a menu or the dialog is used up
      if (event.key === "Escape" && !event.defaultPrevented) {
        // a search field would empty itself
        event.preventDefault();
        onCancel();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [choosing, onCancel]);

  const count = selected.size;
  const every = count > 0 && count === all.length;
  return (
    <>
      <div className="sticky top-0 z-30 -mx-4 flex flex-wrap items-center gap-x-3 gap-y-1.5 border-border border-b bg-background px-4 py-2">
        <div className="flex min-w-0 flex-1 basis-60 flex-wrap items-baseline gap-x-2">
          <h1
            ref={heading}
            tabIndex={-1}
            className="min-w-0 max-w-full truncate font-semibold text-base outline-none"
          >
            {title}
          </h1>
          <span role="status" className="shrink-0 text-muted-foreground text-xs">
            {count === 0
              ? "Select the entries to separate"
              : `${entriesText(count)} selected`}
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <Button
            type="button"
            variant="outline"
            className={BAR_BUTTON}
            disabled={hidden || shown.length === 0}
            onClick={selectShown}
          >
            {allShown ? "Select none" : "Select all"}
          </Button>
          <Button
            type="button"
            variant="ghost"
            className={BAR_BUTTON}
            onClick={onCancel}
          >
            Cancel
          </Button>
          <Button
            type="button"
            variant="outline"
            aria-label="Copy to new lorebook…"
            className={BAR_BUTTON}
            disabled={hidden || count === 0}
            onClick={(event) => open(event.currentTarget, false)}
          >
            <span className="md:hidden">Copy…</span>
            <span className="hidden md:inline">Copy to new lorebook…</span>
          </Button>
          <Button
            type="button"
            aria-label="Move to new lorebook…"
            aria-describedby={every ? "separate-every" : undefined}
            className={BAR_BUTTON}
            disabled={hidden || count === 0 || every}
            onClick={(event) => open(event.currentTarget, true)}
          >
            <span className="md:hidden">Move…</span>
            <span className="hidden md:inline">Move to new lorebook…</span>
          </Button>
        </div>
        {every ? (
          <p id="separate-every" className="w-full text-xs md:text-right">
            At least one entry has to stay.
          </p>
        ) : null}
      </div>
      {hidden ? (
        <HiddenText onReveal={reveal} />
      ) : (
        <div className="flex flex-col gap-2 pt-1 pb-6">
          <EntryFilter {...entryFilter} counts={counts} />
          <p className="text-muted-foreground" aria-live="polite">
            Showing {formatNumber(shown.length)} of {formatNumber(all.length)} entries
          </p>
          <EntryList list={list} shown={shown} keyOf={keyOfListed} isOpen={() => false}>
            {({ draft, index }) => (
              <SelectRow
                draft={draft}
                index={index}
                selected={selected.has(draft.key)}
                onSelect={select}
              />
            )}
          </EntryList>
        </div>
      )}
      {move === null ? null : (
        <SeparateDialog
          id={id}
          name={name}
          version={version}
          move={move}
          places={
            new Set(
              all.flatMap(({ draft }) =>
                selected.has(draft.key) && draft.place !== null ? [draft.place] : [],
              ),
            )
          }
          postFieldNames={postFieldNames}
          onClose={() => setMove(null)}
          onSeparated={onSeparated}
          onLoadNewest={onLoadNewest}
          loading={loading}
          loadError={loadError}
          returnFocus={() => opener.current?.focus()}
        />
      )}
    </>
  );
}

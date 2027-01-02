import {
  type Dispatch,
  type SetStateAction,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { BookBase, BookDrafts } from "./bookDrafts";
import { addEntry, duplicateEntry, type EntryDraft, moveEntry } from "./bookEditing";
import type { OpenEntry } from "./EditEntries";
import type { EntryActions } from "./EntryForm";

/** A removed entry can come back until something else is changed. */
interface Removal {
  key: number;
  before: BookDrafts;
  after: BookDrafts;
}

const withEntries = (now: BookDrafts, entries: readonly EntryDraft[]): BookDrafts =>
  now.book ? { ...now, book: { ...now.book, entries } } : now;

/**
 * Editing the entries of a book: the open entry, what can be done with each,
 * and the way back after a removal.
 */
export function useEntryEditing({
  base,
  draft,
  setDraft,
  clearFilter,
  opened = null,
}: {
  base: BookBase;
  draft: BookDrafts;
  /** the same function while the book is the same */
  setDraft: Dispatch<SetStateAction<BookDrafts>>;
  /** shows every entry, so that an added one is seen */
  clearFilter(): void;
  /** the entry that is open at first */
  opened?: OpenEntry | null;
}) {
  const book = base.document?.book ?? null;
  const entries = draft.book?.entries ?? null;
  const [open, setOpen] = useState(opened);
  const [removal, setRemoval] = useState<Removal | null>(null);
  // the actions stay the same while the draft changes, so that no row is
  // drawn for them
  const latest = useRef(draft);
  latest.current = draft;
  const actions = useMemo<EntryActions>(() => {
    const setEntries = (change: (entries: readonly EntryDraft[]) => EntryDraft[]) =>
      setDraft((now) => {
        const entries = now.book?.entries;
        return entries ? withEntries(now, change(entries)) : now;
      });
    return {
      change: (key, change) =>
        setEntries((entries) =>
          entries.map((entry) => (entry.key === key ? change(entry) : entry)),
        ),
      duplicate: (key) => {
        const entries = latest.current.book?.entries;
        if (book && entries) {
          const after = duplicateEntry(book, entries, key);
          const copy = after[after.findIndex((entry) => entry.key === key) + 1];
          setEntries(() => after);
          setOpen(copy ? { key: copy.key, arrival: "added" } : null);
        }
      },
      move: (key, by) => setEntries((entries) => moveEntry(entries, key, by)),
      remove: (key) => {
        const before = latest.current;
        const entries = before.book?.entries;
        if (entries) {
          const after = withEntries(
            before,
            entries.filter((entry) => entry.key !== key),
          );
          setDraft(after);
          setRemoval({ key, before, after });
          setOpen(null);
        }
      },
    };
  }, [book, setDraft]);

  const removed = removal && removal.after === draft ? removal : null;
  const undoButton = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (removed) {
      undoButton.current?.focus({ preventScroll: true });
    }
  }, [removed]);

  return {
    entries,
    open,
    setOpen,
    actions,
    add: () => {
      if (book && entries) {
        const after = addEntry(book, entries);
        setDraft((now) => withEntries(now, after));
        clearFilter();
        setOpen({ key: after.at(-1)?.key ?? 0, arrival: "added" });
      }
    },
    /** an entry was removed, and nothing changed since */
    canUndo: removed !== null,
    undo: () => {
      if (removed) {
        setDraft(removed.before);
        setOpen({ key: removed.key, arrival: "added" });
      }
    },
    undoButton,
  };
}

import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  type Dispatch,
  type SetStateAction,
  useCallback,
  useMemo,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import { HiddenText, useNsfwHidden } from "@/app/nsfw";
import { ApiErrorMessage } from "@/components/ApiErrorMessage";
import { Button } from "@/components/ui/button";
import { useRested } from "@/lib/rested";
import { lorebookQuery } from "@/post/queries";
import type { PostSearch } from "@/post/search";
import { CardImageMapProvider, useTextMode } from "@/text/CardText";
import { CardImages, ImagesBar } from "@/text/StyledFrame";
import { joinHosts } from "@/text/styled";
import {
  type BookDrafts,
  keptBookDraft,
  type RestoredBook,
  restoredBookDraft,
} from "./bookDrafts";
import { unedited, withBook } from "./cardBooks";
import { type Drafts, dropDraft } from "./drafts";
import { EditEntries, hostsOf } from "./EditEntries";
import { KeptChoice, UndoNotice } from "./EditorBar";
import { useEntryFilter } from "./EntryList";
import { PictureTargetProvider } from "./InsertPicture";
import { editedBookKey, editQuery, readBook, readBookVersion } from "./rawDocument";
import { OutsidePicturesProvider, useShownView } from "./TextEdit";
import { useEntryEditing } from "./useEntryEditing";

const NOTE = "text-muted-foreground text-xs";
const NO_IMAGES = new Map();

/** The entries of a linked book, edited in the card's draft. */
function BookEntries({
  id,
  start,
  edited,
  setDraft,
  busy,
  notices,
  onSettings,
}: {
  id: number;
  /** the book as it was read: what an edit starts with */
  start: RestoredBook | undefined;
  /** once it was edited */
  edited: RestoredBook | undefined;
  setDraft: Dispatch<SetStateAction<Drafts>>;
  busy: boolean;
  /** where the editor's bar says what there is to say */
  notices: HTMLElement | null;
  /** to the lorebook editor, with the entry at this place open */
  onSettings(entry?: number): void;
}) {
  const now = edited ?? start;
  if (!now) {
    throw new Error("a book that was read, or edited");
  }
  const { base, draft, gone } = now;
  const [search, setSearch] = useState<Pick<PostSearch, "filter" | "kind">>({});
  const writeFilter = useCallback(
    (part: Pick<PostSearch, "filter" | "kind">) =>
      setSearch((before) => ({ ...before, ...part })),
    [],
  );
  const entryFilter = useEntryFilter(search, writeFilter);
  const setBook = useCallback(
    (change: SetStateAction<BookDrafts>) =>
      setDraft((all) => {
        const book = all.books.get(id) ?? start;
        if (!book) {
          return all;
        }
        const next = typeof change === "function" ? change(book.draft) : change;
        return next === book.draft ? all : withBook(all, id, { ...book, draft: next });
      }),
    [setDraft, id, start],
  );
  const { entries, open, setOpen, actions, add, canUndo, undo, undoButton } =
    useEntryEditing({
      base,
      draft,
      setDraft: setBook,
      clearFilter: entryFilter.clear,
    });

  // the same function while typing, so that no row is drawn for it
  const latest = useRef({ entries, onSettings });
  latest.current = { entries, onSettings };
  const toSettings = useCallback((key: number) => {
    const { entries, onSettings } = latest.current;
    onSettings(entries?.findIndex((entry) => entry.key === key));
  }, []);

  // the pictures and fonts of this book load when they are allowed for it, not for the card
  const [images, setImages] = useState(false);
  const styled = useTextMode()[0] === "styled";
  const view = useShownView();
  const rested = useRested(entries);
  const linked = useMemo(
    () => joinHosts(styled && rested ? rested.map(hostsOf) : []),
    [styled, rested],
  );

  return (
    <>
      {canUndo && notices
        ? createPortal(
            <UndoNotice button={undoButton} disabled={busy} onUndo={undo}>
              Entry removed.
            </UndoNotice>,
            notices,
          )
        : null}
      {gone ? (
        <p role="status" className="text-xs">
          The version these changes were made on is gone. Saving replaces the same
          fields of the newest version.
        </p>
      ) : null}
      {entries === null ? (
        <div className="flex flex-col items-start gap-2">
          <p role="status" className="text-warn text-xs">
            The entries of this lorebook are not a list, so they can&rsquo;t be edited
            one by one.
          </p>
          <Button
            type="button"
            variant="outline"
            className="h-10 border-control-border px-2.5 md:h-[26px] md:text-xs"
            onClick={() => onSettings()}
          >
            All settings…
          </Button>
        </div>
      ) : (
        <CardImageMapProvider images={NO_IMAGES}>
          <CardImages allowed={images}>
            <OutsidePicturesProvider value={false}>
              <PictureTargetProvider value={null}>
                {linked.hosts.length > 0 && view !== "write" ? (
                  <ImagesBar
                    linked={linked}
                    allowed={images}
                    onAllow={() => setImages(true)}
                    what="lorebook"
                  />
                ) : null}
                <EditEntries
                  entries={entries}
                  actions={actions}
                  open={open}
                  onOpen={setOpen}
                  onAdd={add}
                  entryFilter={entryFilter}
                  onSettings={toSettings}
                />
              </PictureTargetProvider>
            </OutsidePicturesProvider>
          </CardImages>
        </CardImageMapProvider>
      )}
    </>
  );
}

/** A linked lorebook, open below its row: read now, unless it is being edited. */
export function LinkedBook({
  id,
  cardId,
  postFieldNames,
  draftKey,
  edited,
  setDraft,
  busy,
  notices,
  onSettings,
}: {
  id: number;
  cardId: number;
  postFieldNames: string;
  /** where the book's own draft is kept */
  draftKey: string;
  edited: RestoredBook | undefined;
  setDraft: Dispatch<SetStateAction<Drafts>>;
  busy: boolean;
  notices: HTMLElement | null;
  onSettings(entry?: number): void;
}) {
  const client = useQueryClient();
  const read = useQuery({
    ...editQuery(editedBookKey(id).slice(1), (signal) =>
      readBook(client, id, postFieldNames, true, signal),
    ),
    enabled: edited === undefined,
  });
  const start = useMemo(() => read.data && unedited(read.data), [read.data]);
  // changes kept from elsewhere, until they are chosen or discarded
  const [offer, setOffer] = useState(() => (edited ? null : keptBookDraft(draftKey)));
  const { hidden, reveal } = useNsfwHidden((edited ?? start)?.base.post);
  const cards = useQuery(lorebookQuery(id)).data?.cardIds ?? [];
  const others = cards.filter((one) => one !== cardId).length;

  if (!edited && !start) {
    return read.isError ? (
      <ApiErrorMessage error={read.error} />
    ) : (
      <p className="text-muted-foreground">Loading the lorebook…</p>
    );
  }
  if (hidden) {
    return <HiddenText onReveal={reveal} />;
  }
  if (!edited && offer && start) {
    return (
      <div className="flex flex-col gap-2">
        <KeptChoice
          time={offer.time}
          onKeep={async () => {
            const book = await restoredBookDraft(offer, start.base, (version) =>
              readBookVersion(id, version),
            );
            setDraft((now) => withBook(now, id, book));
            setOffer(null);
          }}
          onDiscard={() => {
            dropDraft(draftKey);
            setOffer(null);
          }}
        />
      </div>
    );
  }
  return (
    <div className="flex min-w-0 flex-col gap-2">
      {others > 0 ? (
        <p className={NOTE}>
          Also used by {others} other {others === 1 ? "card" : "cards"}. Changes here
          reach {others === 1 ? "it" : "them"} too.
        </p>
      ) : null}
      <BookEntries
        id={id}
        start={start}
        edited={edited}
        setDraft={setDraft}
        busy={busy}
        notices={notices}
        onSettings={onSettings}
      />
    </div>
  );
}

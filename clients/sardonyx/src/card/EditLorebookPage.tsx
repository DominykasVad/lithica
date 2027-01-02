import { useQueryClient } from "@tanstack/react-query";
import { Link, useLocation, useNavigate } from "@tanstack/react-router";
import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { api } from "@/api/client";
import { unwrap } from "@/api/errors";
import {
  HiddenText,
  NSFW_LOREBOOK_NAME,
  useNsfwHidden,
  useNsfwNamesHidden,
} from "@/app/nsfw";
import { usePrivileges } from "@/app/privileges";
import { useDocumentTitle } from "@/app/title";
import { Button } from "@/components/ui/button";
import { useRested } from "@/lib/rested";
import { PostFields } from "@/post/PostFields";
import { type EditSearch, type PostSearch, placeInBook } from "@/post/search";
import { TextModeProvider, useTextMode } from "@/text/CardText";
import { CardImages, ImagesBar } from "@/text/StyledFrame";
import { joinHosts } from "@/text/styled";
import { bookDifferences } from "./bookDifferences";
import {
  bookDraftsOf,
  changedBook,
  keptBookDraft,
  type RestoredBook,
  restoredBookDraft,
  storedBookDraft,
} from "./bookDrafts";
import {
  type BookDraft,
  type BookFields,
  bookNumberProblem,
  bookOtherEdit,
  bookOtherNames,
  bookProblem,
  isEntry,
  isLeftEmpty,
} from "./bookEditing";
import { EditEntries, hostsOf, type OpenEntry } from "./EditEntries";
import { OtherSection } from "./EditOther";
import { UndoNotice } from "./EditorBar";
import { ShortField, SwitchField } from "./EntryForm";
import { useEntryFilter } from "./EntryList";
import { readBook, readBookVersion } from "./rawDocument";
import { asJson, type Json } from "./rawJson";
import type { Separated } from "./SeparateDialog";
import { SeparateEntries } from "./SeparateEntries";
import { TextViewProvider, TextViewSwitch, useTextView } from "./TextEdit";
import {
  type EditorTab,
  EditorTabs,
  EditorTop,
  OpenEditor,
  type OpenedEditor,
  sameState,
  useEditor,
  useEditSearch,
} from "./useEditor";
import { useEntryEditing } from "./useEntryEditing";

const NOTE = "text-muted-foreground text-xs";

function BookDetails({
  book,
  draft,
  onChange,
}: {
  book: Json;
  draft: BookDraft;
  onChange(part: Partial<BookFields>): void;
}) {
  const id = useId();
  const { fields } = draft;
  return (
    <section aria-label="Lorebook details" className="flex min-w-0 flex-col gap-4">
      <ShortField
        label="Name"
        value={fields.name}
        onChange={(event) => onChange({ name: event.target.value })}
      />
      <div className="flex flex-col gap-1.5">
        <label htmlFor={`${id}-description`} className="font-semibold text-sm">
          Description
        </label>
        <textarea
          id={`${id}-description`}
          value={fields.description}
          onChange={(event) => onChange({ description: event.target.value })}
          rows={4}
          className="w-full min-w-0 resize-y rounded-md border border-control-border bg-card px-2.5 py-2 text-base text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring md:text-sm"
        />
      </div>
      <div className="grid grid-cols-2 gap-3 md:max-w-80">
        <ShortField
          label="Scan depth"
          inputMode="numeric"
          value={fields.scanDepth}
          problem={bookNumberProblem(book, draft, "scanDepth")}
          onChange={(event) => onChange({ scanDepth: event.target.value })}
        />
        <ShortField
          label="Token budget"
          inputMode="numeric"
          value={fields.tokenBudget}
          problem={bookNumberProblem(book, draft, "tokenBudget")}
          onChange={(event) => onChange({ tokenBudget: event.target.value })}
        />
      </div>
      <SwitchField
        label="Entries can trigger other entries"
        checked={fields.recursive}
        onChange={(recursive) => onChange({ recursive })}
      />
    </section>
  );
}

function Editor({
  opened,
  search,
}: {
  opened: OpenedEditor<RestoredBook>;
  search: EditSearch;
}) {
  const { id, fields, postFieldNames, canCreateTags } = opened;
  const client = useQueryClient();
  const navigate = useNavigate();
  const fromCard = useLocation({ select: (one) => one.state.fromCard });
  const editor = useEditor({
    opened,
    back: placeInBook(search),
    fromCard,
    read: (signal) =>
      readBook(
        client,
        id,
        postFieldNames,
        opened.initial.base.document !== null,
        signal,
      ),
    draftsOf: bookDraftsOf,
    storedDraft: storedBookDraft,
    changedOf: changedBook,
    put: (book, version) =>
      unwrap(
        api.PUT("/modules/cards/lorebook/{post_id}", {
          params: { path: { post_id: String(id) }, query: { fields: postFieldNames } },
          body: { version, book },
        }),
      ),
    refresh: () => [
      client.invalidateQueries({ queryKey: ["lorebook", id] }),
      // those that link it show it too
      client.invalidateQueries({ queryKey: ["card"] }),
    ],
  });
  const { base, draft, setDraft, changed, busy } = editor;
  // the entry the card editor asked for
  const [first] = useState((): OpenEntry | null => {
    const key = draft.book?.entries?.[fromCard?.entry ?? -1]?.key;
    return key === undefined
      ? null
      : { key, arrival: fromCard?.problem ? "problem" : "opened" };
  });
  const book = base.document?.book ?? null;
  const [images, setImages] = useState(false);
  const [mode] = useTextMode();
  const textView = useTextView();
  const { hidden, reveal } = useNsfwHidden(base.post);
  const namesHidden = useNsfwNamesHidden(base.post);
  const name = namesHidden
    ? NSFW_LOREBOOK_NAME
    : base.post.lorebook?.name || `post ${id}`;
  useDocumentTitle(`Edit ${name}`);

  const writeFilter = useCallback(
    (part: Pick<PostSearch, "filter" | "kind">) =>
      navigate({
        to: "/posts/$id/edit",
        params: { id: String(id) },
        search: { ...search, ...part },
        state: sameState,
        replace: true,
        resetScroll: false,
      }),
    [navigate, id, search],
  );
  const entryFilter = useEntryFilter(search, writeFilter);

  const setBook = useCallback(
    (change: (book: BookDraft) => Partial<BookDraft>) =>
      setDraft((now) =>
        now.book ? { ...now, book: { ...now.book, ...change(now.book) } } : now,
      ),
    [setDraft],
  );

  const { entries, open, setOpen, actions, add, canUndo, undo, undoButton } =
    useEntryEditing({
      base,
      draft,
      setDraft,
      clearFilter: entryFilter.clear,
      opened: first,
    });

  const problem = useMemo(
    () => (book && draft.book && changed ? bookProblem(book, draft.book) : null),
    [book, draft.book, changed],
  );
  const showProblem = (key: number) => {
    // closed first: what is folded in it is then unfolded around the problem
    setOpen(null);
    setTimeout(() => setOpen({ key, arrival: "problem" }));
    if (current?.id !== "entries") {
      navigate({
        to: "/posts/$id/edit",
        params: { id: String(id) },
        search: { ...search, tab: "entries" },
        state: sameState,
        replace: true,
        resetScroll: false,
      });
    }
  };

  const can = usePrivileges();
  const canSeparate = book !== null && (can?.("posts:create:identified") ?? false);
  const enough =
    (entries?.filter((entry) => isEntry(entry) && !isLeftEmpty(entry)).length ?? 0) > 1;
  const [separating, setSeparating] = useState(false);
  const [separated, setSeparated] = useState<Separated | null>(null);
  const separateButton = useRef<HTMLButtonElement>(null);
  const separatedLink = useRef<HTMLAnchorElement>(null);
  // where the focus goes once the mode has ended
  const left = useRef<"button" | "link" | null>(null);
  const leave = useCallback(() => {
    left.current = "button";
    setSeparating(false);
  }, []);
  useEffect(() => {
    if (!separating && left.current) {
      (left.current === "button" ? separateButton : separatedLink).current?.focus();
      left.current = null;
    }
  }, [separating]);

  const styled = mode === "styled";
  const rested = useRested(entries);
  const linked = useMemo(
    () => joinHosts(styled && rested ? rested.map(hostsOf) : []),
    [styled, rested],
  );

  const tabs: EditorTab[] = [];
  if (entries) {
    tabs.push({
      id: "entries",
      label: `Entries (${entries.filter(isEntry).length})`,
      content: (
        <EditEntries
          entries={entries}
          actions={actions}
          open={open}
          onOpen={setOpen}
          onAdd={add}
          entryFilter={entryFilter}
        >
          {canSeparate ? (
            <>
              {editor.dirty && enough ? (
                <span id="separate-save" className={NOTE}>
                  Save first to separate entries
                </span>
              ) : null}
              <Button
                ref={separateButton}
                type="button"
                variant="outline"
                aria-describedby={editor.dirty && enough ? "separate-save" : undefined}
                disabled={editor.dirty || !enough}
                onClick={() => {
                  // what is open now may not be there afterwards
                  setOpen(null);
                  setSeparated(null);
                  setSeparating(true);
                }}
                className="h-10 scroll-mt-28 border-control-border px-2.5 md:h-7 md:text-xs"
              >
                Separate entries…
              </Button>
            </>
          ) : null}
        </EditEntries>
      ),
    });
  }
  tabs.push({
    id: "lorebook",
    label: "Lorebook",
    content: (
      <div className="flex max-w-3xl flex-col gap-6">
        {book && draft.book ? (
          <BookDetails
            book={book}
            draft={draft.book}
            onChange={(part) =>
              setBook((now) => ({ fields: { ...now.fields, ...part } }))
            }
          />
        ) : null}
        {fields.length > 0 ? (
          <section aria-label="Post details" className="flex min-w-0 flex-col gap-4">
            <PostFields
              draft={draft.post}
              onChange={(part) =>
                setDraft((now) => ({ ...now, post: { ...now.post, ...part } }))
              }
              fields={fields}
              canCreateTags={canCreateTags}
              knownTags={base.post.tags}
              tagsNote={
                <p className={NOTE}>
                  The tags stay in Lithica: a lorebook file has none.
                </p>
              }
              sourceNote={
                <p className={NOTE}>
                  Put the current address first. Older ones can stay below it.
                </p>
              }
              sourceLast
            />
          </section>
        ) : null}
      </div>
    ),
  });
  if (book && draft.book) {
    const { other } = draft.book;
    const names = bookOtherNames(book, other);
    tabs.push({
      id: "other",
      label: "Other data",
      content:
        names.length === 0 ? (
          <p className="text-muted-foreground">This lorebook has no other data.</p>
        ) : (
          <div className="flex flex-col gap-6">
            {names.map((one) => (
              <OtherSection
                key={one}
                name={one}
                own={{ text: asJson(book[one]), links: false }}
                notes="Other programs read this. A wrong value can break the lorebook there."
                edit={other.get(one)}
                onChange={(field, text) =>
                  setBook((now) => ({
                    other: new Map(now.other).set(
                      field,
                      bookOtherEdit(book, field, text),
                    ),
                  }))
                }
              />
            ))}
          </div>
        ),
    });
  }
  const current = tabs.find((one) => one.id === search.tab) ?? tabs[0];
  const { entry: wrong = null, text: why = "" } = problem ?? {};

  if (separating && entries && base.document) {
    return (
      <SeparateEntries
        id={id}
        name={name}
        post={base.post}
        version={base.document.version}
        entries={entries}
        entryFilter={entryFilter}
        postFieldNames={postFieldNames}
        onCancel={leave}
        onSeparated={(done) => {
          left.current = "link";
          setSeparated(done);
          setSeparating(false);
          editor.loadNewest();
        }}
        onLoadNewest={() => editor.loadNewest(leave)}
        loading={busy}
        loadError={editor.discardError}
      />
    );
  }

  return (
    <>
      <EditorTop
        editor={editor}
        title={`Edit ${name}`}
        what="lorebook"
        problem={
          !problem ? null : wrong ? (
            <span className="flex flex-wrap items-center gap-x-2">
              <span className="wrap-anywhere min-w-0">
                {hidden || namesHidden ? "An entry" : `“${wrong.title}”`}: {why}
              </span>
              {hidden ? null : (
                <button
                  type="button"
                  onClick={() => showProblem(wrong.key)}
                  className="min-h-10 cursor-pointer px-1 text-link underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-ring md:min-h-0"
                >
                  Show
                </button>
              )}
            </span>
          ) : (
            why
          )
        }
        differences={(newest) =>
          bookDifferences(newest, { book: changed, post: editor.postChanges })
        }
      >
        {canUndo && !hidden ? (
          <UndoNotice button={undoButton} disabled={busy} onUndo={undo}>
            Entry removed.
          </UndoNotice>
        ) : null}
        {separated && !editor.dirty ? (
          <p role="status" className="wrap-anywhere w-full text-xs">
            {separated.text}{" "}
            <Link
              ref={separatedLink}
              to="/posts/$id"
              params={{ id: String(separated.newId) }}
              className="inline-flex min-h-10 items-center text-link underline-offset-4 hover:underline md:min-h-0"
            >
              {namesHidden ? NSFW_LOREBOOK_NAME : separated.name}
            </Link>
          </p>
        ) : null}
      </EditorTop>
      {hidden ? (
        <HiddenText onReveal={reveal} />
      ) : (
        <TextModeProvider mode={styled ? "styled" : "readable"}>
          <CardImages allowed={images}>
            <TextViewProvider value={textView.view}>
              <fieldset disabled={busy} className="min-w-0">
                <legend className="sr-only">The lorebook</legend>
                <EditorTabs
                  id={id}
                  search={search}
                  what="lorebook"
                  tabs={tabs}
                  current={current}
                  aside={
                    current?.id === "entries" ? <TextViewSwitch {...textView} /> : null
                  }
                >
                  {book && entries === null ? (
                    <p role="status" className="pt-2 text-warn text-xs">
                      The entries of this lorebook are not a list, so they can&rsquo;t
                      be edited one by one. They are kept as they are, under Other data.
                    </p>
                  ) : null}
                  {linked.hosts.length > 0 &&
                  current?.id === "entries" &&
                  textView.view !== "write" ? (
                    <div className="border-border border-b py-2.5">
                      <ImagesBar
                        linked={linked}
                        allowed={images}
                        onAllow={() => setImages(true)}
                        what="lorebook"
                      />
                    </div>
                  ) : null}
                </EditorTabs>
              </fieldset>
            </TextViewProvider>
          </CardImages>
        </TextModeProvider>
      )}
    </>
  );
}

/** The editor of a lorebook, its entries and its post's fields, with one Save. */
export function EditLorebook({ param, id }: { param: string; id: number }) {
  const client = useQueryClient();
  const search = useEditSearch();
  const fromCard = useLocation({ select: (one) => one.state.fromCard });
  return (
    <OpenEditor
      param={param}
      id={id}
      what="lorebook"
      nameOf={(post) => (post.lorebook ? (post.lorebook.name ?? null) : undefined)}
      hiddenName={NSFW_LOREBOOK_NAME}
      back={placeInBook(search)}
      fromCard={fromCard}
      goOn={fromCard !== undefined}
      read={(fields, withBook, signal) =>
        readBook(client, id, fields, withBook, signal)
      }
      draftsOf={bookDraftsOf}
      keptDraft={keptBookDraft}
      restored={(stored, now) =>
        stored
          ? restoredBookDraft(stored, now, (number) => readBookVersion(id, number))
          : null
      }
    >
      {(opened) => <Editor opened={opened} search={search} />}
    </OpenEditor>
  );
}

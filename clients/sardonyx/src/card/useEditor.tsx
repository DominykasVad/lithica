/**
 * What the editors of `/posts/$id/edit` have in common: a card's and a
 * lorebook's document, edited together with the post's fields.
 */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  type HistoryState,
  Link,
  Navigate,
  useBlocker,
  useNavigate,
  useSearch,
} from "@tanstack/react-router";
import {
  type ComponentProps,
  type ReactNode,
  type RefObject,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { api } from "@/api/client";
import { unwrap } from "@/api/errors";
import { infoQuery, useHasCards } from "@/app/info";
import { usePrivileges } from "@/app/privileges";
import { useDocumentTitle } from "@/app/title";
import { useAuth } from "@/auth/AuthProvider";
import { ApiErrorMessage } from "@/components/ApiErrorMessage";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  changes,
  type Draft,
  draftOf,
  type EditField,
  editableFields,
  savedPost,
} from "@/post/edit";
import { isConflict } from "@/post/PostActions";
import { type Post, postFields } from "@/post/queries";
import type { EditSearch, FromCard } from "@/post/search";
import { DOCUMENT_EDIT_PRIVILEGE } from "@/versions/RestoreControl";
import type { BookBase } from "./bookDrafts";
import { ConflictDialog } from "./ConflictDialog";
import { discardNote } from "./cardBooks";
import { draftKey, dropDraft, isKept } from "./drafts";
import { EditorBar, KeptDraft, SaveErrors } from "./EditorBar";
import type { PostChanges } from "./postDifferences";
import { editedBookKey, editQuery, putBook, staleBook } from "./rawDocument";
import type { Json } from "./rawJson";
import {
  type AnyBase,
  type Done,
  isChanged,
  type Part,
  partlyText,
  type SavedStep,
  savedText,
  saveInOrder,
  withStep,
} from "./saving";
import { type KeptPart, useKeptDraft } from "./useKeptDraft";

/** What an edit is made on, and what the fields then hold. */
export interface EditStart<Base, Drafts> {
  base: Base;
  draft: Drafts;
  /** the base is older than what the site has now */
  behind: boolean;
  /** the version the document was edited in is gone: the base is the newest one */
  gone: boolean;
}

/** For a navigation that stays in the editor: what its history entry says stays too. */
export const sameState = ({ fromCard, goOn }: HistoryState): HistoryState => ({
  fromCard,
  goOn,
});

/** The link out of an editor: to the post's page, or to the card editor it came from. */
function BackLink({
  id,
  what,
  search,
  fromCard,
  ...link
}: {
  id: string;
  what: "card" | "lorebook";
  search: EditSearch;
  fromCard: FromCard | undefined;
} & Omit<ComponentProps<"a">, "id">) {
  return fromCard ? (
    <Link
      to="/posts/$id/edit"
      params={{ id: String(fromCard.id) }}
      search={fromCard.search}
      state={{ goOn: { book: Number(id) } }}
      {...link}
    >
      Back to card
    </Link>
  ) : (
    <Link to="/posts/$id" params={{ id }} search={search} {...link}>
      Back to {what}
    </Link>
  );
}

/** What an editor is opened with. */
export interface OpenedEditor<Start> {
  id: number;
  initial: Start;
  /** `initial` is a draft that was kept */
  kept: boolean;
  /** where the draft of a post is kept: the account's, as it was opened */
  keyOf(id: number): string;
  fields: readonly EditField[];
  postFieldNames: string;
  canCreateTags: boolean;
}

/** Lorebooks edited and saved together with a card. */
export interface WithBooks<Drafts> {
  /** those with something to save, in the order of saving; the same function each time */
  parts: (draft: Drafts) => readonly Part[];
  /** the drafts stored for them; the same function each time */
  kept: (draft: Drafts) => readonly KeptPart[];
  /** what is left of them once a request went through */
  leftAfter(draft: Drafts, step: SavedStep): Drafts;
  /** go on with what the site has of the book now */
  renewed(draft: Drafts, newest: BookBase): Drafts;
  read(id: number): Promise<BookBase>;
  /** how messages call it */
  labelOf(id: number): string;
}

type DocumentOf<Base extends AnyBase> = NonNullable<Base["document"]>;

/** The edit of a post and its document: its state, keeping it, saving it. */
export function useEditor<
  Base extends AnyBase,
  Drafts extends { post: Draft },
  Changed extends object,
>({
  opened: { id, initial, kept, keyOf, fields, postFieldNames },
  back,
  fromCard,
  read,
  draftsOf,
  storedDraft,
  changedOf,
  ontoNewest,
  put,
  refresh,
  books,
}: {
  opened: OpenedEditor<EditStart<Base, Drafts>>;
  /** the search of the post's page, to go back to */
  back: EditSearch;
  /** the card editor to go back to instead */
  fromCard?: FromCard;
  read(signal?: AbortSignal): Promise<Base>;
  draftsOf(base: Base): Drafts;
  /** the same function each time, as `changedOf` */
  storedDraft: (base: Base, draft: Drafts, time: number) => object;
  /** the document to save; null when nothing of it changed */
  changedOf: (base: Base, draft: Drafts) => Changed | null;
  /** what of the newest version a save over it has to take along */
  ontoNewest?(changed: Changed, newest: DocumentOf<Base>): Changed;
  put(changed: Changed, version: number): Promise<{ post?: Post; version?: number }>;
  /** what else shows the document */
  refresh(): Promise<unknown>[];
  /** the lorebooks saved with it, before it */
  books?: WithBooks<Drafts>;
}) {
  const key = keyOf(id);
  const client = useQueryClient();
  const navigate = useNavigate();
  const [base, setBase] = useState(initial.base);
  const [draft, setDraft] = useState(initial.draft);
  // what a restored draft was made on, against what the site has
  const [{ behind, gone }, setPlace] =
    useState<Pick<EditStart<Base, Drafts>, "behind" | "gone">>(initial);
  // what was saved when something after it then was not
  const [done, setDone] = useState<readonly Done[]>([]);
  // what a save is at: the lorebook, or null for what the editor is about
  const failing = useRef<number | null>(null);
  const labelOf = books?.labelOf ?? NO_BOOK;

  const postChanges: PostChanges = useMemo(
    () => changes(base.post, draft.post, fields),
    [base.post, draft.post, fields],
  );
  const changed = useMemo(() => changedOf(base, draft), [changedOf, base, draft]);
  const partsOfBooks = books?.parts;
  const keptOfBooks = books?.kept;
  const parts = useMemo((): Part[] => {
    const own = { book: null, base, post: postChanges, document: changed };
    return [...(partsOfBooks?.(draft) ?? []), ...(isChanged(own) ? [own] : [])];
  }, [partsOfBooks, base, draft, postChanges, changed]);
  const dirty = parts.length > 0;

  const state = useMemo(() => ({ base, draft }), [base, draft]);
  const partsOf = useCallback(
    (now: { base: Base; draft: Drafts }): KeptPart[] => [
      {
        key,
        of: now.draft,
        dirty:
          Object.keys(changes(now.base.post, now.draft.post, fields)).length > 0 ||
          changedOf(now.base, now.draft) !== null ||
          (partsOfBooks?.(now.draft).length ?? 0) > 0,
        stored: (time) => storedDraft(now.base, now.draft, time),
      },
      ...(keptOfBooks?.(now.draft) ?? []),
    ],
    [key, fields, changedOf, storedDraft, partsOfBooks, keptOfBooks],
  );
  const keeping = useKeptDraft(state, partsOf, kept);
  // the changes are kept in this browser: leaving asks (in the app, and the
  // tab) only when they can't be; another tab of the editor is not leaving
  useBlocker({
    shouldBlockFn: ({ current, next }) =>
      current.pathname !== next.pathname &&
      !keeping.store() &&
      !window.confirm("Your changes are not saved. Leave and lose them?"),
    enableBeforeUnload: () => dirty && !keeping.store(),
    disabled: !dirty,
  });

  const save = useMutation({
    /** `over`: that one over what the site has now, not over what was read. */
    mutationFn: async ({ over }: { over: { book: number | null } | null }) => {
      let now = { base, draft };
      let saved = done;
      const tell = (next: readonly Done[]) => {
        saved = next;
        setDone(next);
      };
      const leave = (left: typeof now) => {
        now = left;
        setBase(left.base);
        setDraft(left.draft);
        // at once: the page may have been left meanwhile
        keeping.replace(left);
      };
      await saveInOrder(
        parts,
        {
          read: (book) => (book === null || !books ? read() : books.read(book)),
          putPost: ({ book, post }, version) =>
            unwrap(
              api.PUT("/post/{post_id}", {
                params: {
                  path: { post_id: String(book ?? id) },
                  query: { fields: postFieldNames },
                },
                body: { version, ...post },
              }),
            ),
          putDocument: ({ book }, document, version) =>
            book === null
              ? put(document as Changed, version)
              : putBook(book, document as Json, version, postFieldNames),
        },
        {
          over,
          ontoNewest: ({ book }, document, newest) =>
            book === null && ontoNewest
              ? ontoNewest(document as Changed, newest.document as DocumentOf<Base>)
              : document,
          onPart: ({ book, post }) => {
            failing.current = book;
            if (Object.keys(post).length > 0) {
              tell(saved.filter((one) => one.book !== book));
            }
          },
          onSaved: (step) => {
            const { post, book } = step;
            if (post) {
              savedPost(client, post, step.what === "post" ? step.changes : undefined);
            }
            tell(withStep(saved, step));
            if (book !== null && books) {
              leave({ ...now, draft: books.leftAfter(now.draft, step) });
              if (step.what === "document" || !step.more) {
                keeping.drop(keyOf(book));
                for (const queryKey of staleBook(book)) {
                  client.invalidateQueries({ queryKey });
                }
                client.resetQueries({ queryKey: editedBookKey(book) });
              }
            } else if (step.what === "post" && step.more) {
              // if the document now fails, only that is left to send
              leave({
                base: { ...now.base, post: step.post },
                draft: { ...now.draft, post: draftOf(step.post) },
              });
            }
          },
        },
      );
      return savedText(saved, labelOf);
    },
    onSuccess: () => {
      keeping.finish(key);
      return Promise.all([
        client.invalidateQueries({ queryKey: ["post", id] }),
        client.invalidateQueries({ queryKey: ["posts"] }),
        ...refresh(),
      ]);
    },
  });

  // the saves that met a newer version, counted while the dialog is open,
  // and whose version it was: a lorebook's, or null for the document's own
  const [conflict, setConflict] = useState<Conflict | null>(null);
  const saveButton = useRef<HTMLButtonElement>(null);
  const submit = (over: { book: number | null } | null) =>
    save.mutate(
      { over },
      {
        onError: (error) =>
          setConflict((now) =>
            isConflict(error)
              ? { attempt: (now?.attempt ?? 0) + 1, book: failing.current }
              : null,
          ),
        // not called when the page was left meanwhile
        onSuccess: (saved) => {
          // the page says what was saved at its top; a list in it would
          // take over how far down the editor was
          window.scrollTo({ top: 0 });
          if (fromCard) {
            navigate({
              to: "/posts/$id/edit",
              params: { id: String(fromCard.id) },
              search: fromCard.search,
              replace: true,
              ignoreBlocker: true,
              state: {
                goOn: { book: id, saved: `Lorebook ${saved.replace(/^S/, "s")}` },
              },
            });
            return;
          }
          navigate({
            to: "/posts/$id",
            params: { id: String(id) },
            search: back,
            replace: true,
            ignoreBlocker: true,
            state: { saved },
          });
        },
      },
    );

  /** Without the edit; what is typed in an unlinked lorebook stays its draft. */
  const dropMine = (newest: Base) => {
    if (books) {
      keeping.store();
    }
    for (const { book } of books?.parts(draft) ?? []) {
      if (book !== null) {
        keeping.drop(keyOf(book));
      }
    }
    setBase(newest);
    setDraft(draftsOf(newest));
    setDone([]);
    save.reset();
  };
  const discardMine = useMutation({
    mutationFn: async (book: number | null): Promise<() => void> => {
      if (book !== null && books) {
        const newest = await books.read(book);
        return () => {
          setDraft((now) => books.renewed(now, newest));
          save.reset();
        };
      }
      const newest = await read();
      return () => {
        dropMine(newest);
        setPlace({ behind: false, gone: false });
      };
    },
    onSuccess: (go) => {
      go();
      setConflict(null);
    },
  });

  return {
    id,
    back,
    fromCard,
    base,
    draft,
    setDraft,
    gone,
    changed,
    postChanges,
    /** what a Save would send, in its order */
    parts,
    dirty,
    busy: save.isPending || discardMine.isPending,
    done,
    /** where the unsaved changes are */
    state: keeping.state,
    /** Store them now; false when the browser doesn't take them. */
    store: keeping.store,
    saving: save.isPending,
    saveError: save.error,
    discardError: discardMine.error,
    saveButton: saveButton as RefObject<HTMLButtonElement | null>,
    submit,
    discard: () => {
      if (behind) {
        // the base is an old version: go on from the newest
        discardMine.mutate(null);
      } else {
        dropMine(base);
      }
    },
    discardMine: (book: number | null) => discardMine.mutate(book),
    /** Go on from the newest version; `onLoaded` once it is read. */
    loadNewest: (onLoaded?: () => void) =>
      discardMine.mutate(null, { onSuccess: onLoaded }),
    conflict,
    keepEditing: () => {
      setConflict(null);
      save.reset();
      discardMine.reset();
    },
    read,
    labelOf,
  };
}

interface Conflict {
  attempt: number;
  book: number | null;
}

const NO_BOOK = (id: number) => `lorebook ${id}`;

/** The bar over the editor, and what it says; a conflict opens its dialog. */
export function EditorTop<Base extends AnyBase>({
  editor,
  title,
  what,
  problem,
  differences,
  bookDifferences,
  children,
}: {
  editor: Pick<
    ReturnType<typeof useEditor<Base, { post: Draft }, object>>,
    | "id"
    | "back"
    | "fromCard"
    | "read"
    | "gone"
    | "dirty"
    | "busy"
    | "done"
    | "parts"
    | "labelOf"
    | "state"
    | "saving"
    | "saveError"
    | "discardError"
    | "saveButton"
    | "submit"
    | "discard"
    | "discardMine"
    | "conflict"
    | "keepEditing"
  >;
  title: string;
  /** what is edited */
  what: "card" | "lorebook";
  /** why it can't be saved */
  problem: ReactNode;
  /** what saving mine would change of the newest version */
  differences(newest: Base): ReactNode[];
  /** the same of a lorebook saved with it */
  bookDifferences?: {
    read(id: number): Promise<BookBase>;
    differences(id: number, newest: BookBase): ReactNode[];
  };
  /** what else there is to say in the bar */
  children?: ReactNode;
}) {
  const { id, conflict, dirty, busy, gone } = editor;
  const canSave = problem === null;
  const partly = partlyText(editor.done, editor.parts, what, editor.labelOf);
  const saved = partly ?? "Nothing was saved. Everything you typed is still here.";
  const book = conflict?.book ?? null;
  const dialog = {
    busy,
    canSave,
    error: editor.discardError,
    onSave: () => editor.submit({ book }),
    onKeep: editor.keepEditing,
    onDiscard: () => editor.discardMine(book),
    returnFocus: () => editor.saveButton.current?.focus(),
  };
  return (
    <>
      <EditorBar
        title={title}
        state={dirty ? editor.state : null}
        back={
          <BackLink
            id={String(id)}
            what={what}
            search={editor.back}
            fromCard={editor.fromCard}
          />
        }
        canDiscard={dirty && !busy}
        discardNote={discardNote(
          editor.parts.filter((part) => part.book !== null).length,
        )}
        onDiscard={editor.discard}
        saveButton={editor.saveButton}
        canSave={dirty && !busy && canSave}
        saving={editor.saving}
        onSave={() => editor.submit(null)}
      >
        {gone ? (
          <p role="status" className="w-full text-xs">
            The version these changes were made on is gone. Saving replaces the same
            fields of the newest version.
          </p>
        ) : null}
        {problem ? (
          <div role="alert" className="w-full text-destructive text-xs">
            {problem}
          </div>
        ) : null}
        {children}
        {conflict === null ? (
          <SaveErrors
            save={editor.saveError}
            partly={partly}
            discard={editor.discardError}
          />
        ) : null}
      </EditorBar>
      {conflict === null ? null : book !== null && bookDifferences ? (
        <ConflictDialog
          key={book}
          id={book}
          attempt={conflict.attempt}
          what="lorebook"
          readNewest={() => bookDifferences.read(book)}
          differences={(newest) => bookDifferences.differences(book, newest)}
          saved={`The site has a newer version of ${editor.labelOf(book)}. ${saved}`}
          {...dialog}
        />
      ) : (
        <ConflictDialog
          key="own"
          id={id}
          attempt={conflict.attempt}
          what={what}
          readNewest={editor.read}
          differences={differences}
          saved={saved}
          {...dialog}
        />
      )}
    </>
  );
}

export interface EditorTab {
  id: string;
  label: string;
  content: ReactNode;
}

/** The parts of the document; the open one is in the URL. */
export function EditorTabs({
  id,
  search,
  what,
  tabs,
  current,
  aside,
  children,
}: {
  id: number;
  search: EditSearch;
  what: string;
  tabs: readonly EditorTab[];
  current: EditorTab | undefined;
  /** beside the names of the tabs */
  aside: ReactNode;
  /** between the names and the open tab */
  children?: ReactNode;
}) {
  const navigate = useNavigate();
  return (
    <Tabs
      value={current?.id}
      onValueChange={(tab) =>
        navigate({
          to: "/posts/$id/edit",
          params: { id: String(id) },
          search: { ...search, tab },
          state: sameState,
          replace: true,
          resetScroll: false,
        })
      }
      className="min-w-0"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-border border-b pb-1.5">
        <TabsList
          aria-label={`Parts of the ${what}`}
          className="gap-0.5 border-b-0 p-0"
        >
          {tabs.map((one) => (
            <TabsTrigger
              key={one.id}
              value={one.id}
              className="mb-0 min-h-10 rounded-md border-b-0 px-2.5 font-normal text-foreground text-sm hover:bg-muted data-[state=active]:border-transparent data-[state=active]:bg-accent data-[state=active]:font-semibold data-[state=active]:text-accent-foreground md:h-7 md:min-h-0 md:text-xs"
            >
              {one.label}
            </TabsTrigger>
          ))}
        </TabsList>
        {aside}
      </div>
      {children}
      {tabs.map((one) => (
        <TabsContent key={one.id} value={one.id} className="pt-3 pb-6">
          {one.content}
        </TabsContent>
      ))}
    </Tabs>
  );
}

/** Reads the kept drafts, once, before the editor is drawn. */
function GoOnWith({ read, onDone }: { read(): Promise<void>; onDone(): void }) {
  const started = useRef(false);
  // biome-ignore lint/correctness/useExhaustiveDependencies: once, as it comes up
  useEffect(() => {
    if (!started.current) {
      started.current = true;
      read().then(onDone, onDone);
    }
  }, []);
  return <p className="text-muted-foreground">Reading your changes…</p>;
}

/** The editor once its document is read and a kept draft was offered, or why there is none. */
export function OpenEditor<
  Base extends AnyBase,
  Drafts,
  Stored extends { time: number },
>({
  param,
  id,
  what,
  nameOf,
  hiddenName,
  back,
  fromCard,
  goOn = false,
  read,
  draftsOf,
  keptDraft,
  restored,
  alongWith,
  children,
}: {
  param: string;
  id: number;
  what: "card" | "lorebook";
  /** the name of the post's document; undefined when the post has none */
  nameOf(post: Post): string | null | undefined;
  hiddenName: string;
  back: EditSearch;
  fromCard?: FromCard;
  /** come from, or back from, the other editor: a kept draft is opened without asking */
  goOn?: boolean;
  read(fields: string, withDocument: boolean, signal?: AbortSignal): Promise<Base>;
  draftsOf(base: Base): Drafts;
  keptDraft(key: string): Stored | null;
  /** `stored` is null only to go on without a draft; null when there is nothing then */
  restored(
    stored: Stored | null,
    now: Base,
    opened: Pick<OpenedEditor<unknown>, "keyOf" | "postFieldNames">,
  ): Promise<EditStart<Base, Drafts>> | null;
  /** the lorebooks a kept draft was made together with */
  alongWith?(stored: Stored): readonly number[];
  children(opened: OpenedEditor<EditStart<Base, Drafts>>): ReactNode;
}) {
  const valid = Number.isSafeInteger(id) && id > 0;
  const info = useQuery(infoQuery);
  const hasCards = useHasCards();
  const can = usePrivileges();
  const fields = editableFields(can);
  const canEditDocument = can?.(DOCUMENT_EDIT_PRIVILEGE) ?? false;
  const canEdit = canEditDocument || fields.length > 0;
  const names = postFields(hasCards);
  // Once open, the editor stays as it is: a login that ends meanwhile must
  // not take what was typed with it.
  const [open, setOpen] = useState<OpenedEditor<EditStart<Base, Drafts>> | null>(null);
  // the draft kept from before, until it is chosen or discarded
  const [offer, setOffer] = useState<Stored | null>(null);
  // going on without asking: until the drafts are read
  const [going, setGoing] = useState(goOn);
  const { user } = useAuth();
  const base = useQuery({
    ...editQuery([what, id, names, canEditDocument], (signal) =>
      read(names, canEditDocument, signal),
    ),
    enabled: valid && hasCards && canEdit && open === null,
  });
  useDocumentTitle(valid ? `Edit post ${id}` : null);

  const backLink = (
    <BackLink
      id={param}
      what={what}
      search={back}
      fromCard={fromCard}
      className="inline-flex min-h-10 items-center self-start text-link underline-offset-4 hover:underline md:min-h-0"
    />
  );

  const keepOffer = async (from: NonNullable<typeof open>) => {
    const initial = await restored(offer, from.initial.base, from);
    if (initial) {
      setOpen({ ...from, initial, kept: true });
    }
    setOffer(null);
  };
  if (open && going) {
    // what can't be read now is asked about, as a draft is otherwise
    return <GoOnWith read={() => keepOffer(open)} onDone={() => setGoing(false)} />;
  }
  if (open && offer) {
    const now = open.initial.base;
    const along = (alongWith?.(offer) ?? []).map(open.keyOf).filter(isKept);
    return (
      <>
        <KeptDraft
          id={id}
          name={nameOf(now.post)}
          hiddenName={hiddenName}
          post={now.post}
          time={offer.time}
          discardNote={discardNote(along.length)}
          onKeep={() => keepOffer(open)}
          onDiscard={() => {
            for (const key of [open.keyOf(id), ...along]) {
              dropDraft(key);
            }
            setOffer(null);
          }}
        />
        {backLink}
      </>
    );
  }
  if (open) {
    return children(open);
  }
  if (
    !valid ||
    (info.data && !hasCards) ||
    (base.data && nameOf(base.data.post) === undefined)
  ) {
    return <Navigate to="/posts/$id" params={{ id: param }} search={back} replace />;
  }
  if (can && base.data) {
    setOffer(keptDraft(draftKey(id, user)));
    setOpen({
      id,
      initial: {
        base: base.data,
        draft: draftsOf(base.data),
        behind: false,
        gone: false,
      },
      kept: false,
      keyOf: (one) => draftKey(one, user),
      fields,
      postFieldNames: names,
      canCreateTags: can("tags:create"),
    });
  }
  return (
    <>
      {info.isError || base.isError ? (
        <ApiErrorMessage error={info.error ?? base.error} />
      ) : can && !canEdit ? (
        <p>Your rank can&rsquo;t change anything on this {what}.</p>
      ) : (
        <p className="text-muted-foreground">Loading the {what}…</p>
      )}
      {backLink}
    </>
  );
}

/** Where the editor is: the list and the place in it, and the tab. */
export const useEditSearch = () => useSearch({ from: "/posts/$id/edit" });

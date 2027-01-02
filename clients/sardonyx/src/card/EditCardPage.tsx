import { type QueryClient, useQuery, useQueryClient } from "@tanstack/react-query";
import { useLocation, useNavigate } from "@tanstack/react-router";
import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { api } from "@/api/client";
import { asApiError, unwrap } from "@/api/errors";
import { infoQuery } from "@/app/info";
import {
  DEFAULT_NSFW_TAG,
  HiddenText,
  NSFW_CARD_NAME,
  NSFW_LOREBOOK_NAME,
  useNsfwHidden,
  useNsfwNamesHidden,
} from "@/app/nsfw";
import { useDocumentTitle } from "@/app/title";
import { Select } from "@/components/Select";
import { useRested } from "@/lib/rested";
import { cardQuery } from "@/post/queries";
import { type EditSearch, placeInList } from "@/post/search";
import { CardImageMapProvider, TextModeProvider, useTextMode } from "@/text/CardText";
import { CardImages, ImagesBar } from "@/text/StyledFrame";
import { imageHosts } from "@/text/styled";
import { bookDifferences } from "./bookDifferences";
import { keptBookDraft } from "./bookDrafts";
import { isEntry } from "./bookEditing";
import { buildCardImageMap } from "./CardViewer";
import {
  linkBook,
  moveBook,
  type ProblemOfBook,
  problemOfBooks,
  restoredBooks,
  unlinkBook,
} from "./cardBooks";
import { cardDifferences } from "./cardDifferences";
import {
  type Base,
  changedList,
  type Drafts,
  draftsOf,
  keptDraft,
  type RawCard,
  type Restored,
  restored,
  type StoredDraft,
} from "./drafts";
import { EditDetails, FIELD } from "./EditDetails";
import { EditGreetings } from "./EditGreetings";
import { EditImageLinks, useDraftImageLinks } from "./EditImageLinks";
import { EditLorebooks } from "./EditLorebooks";
import { EditOther } from "./EditOther";
import { UndoNotice } from "./EditorBar";
import {
  type CardDraft,
  cardProblem,
  editedCard,
  isV1Card,
  NOTE_ROLES,
  type NoteDraft,
  needsV3,
  otherEdit,
  type TextField,
  withAssetsOf,
} from "./editing";
import { type PictureTarget, PictureTargetProvider } from "./InsertPicture";
import { LinkedBook } from "./LinkedBook";
import { readBook, readBookVersion, readRaw, readRawVersion } from "./rawDocument";
import { asList, type Json } from "./rawJson";
import {
  OutsidePicturesProvider,
  TextEdit,
  TextViewProvider,
  TextViewSwitch,
  useTextView,
} from "./TextEdit";
import { useCardBooks } from "./useCardBooks";
import {
  type EditorTab,
  EditorTabs,
  EditorTop,
  OpenEditor,
  type OpenedEditor,
  useEditor,
  useEditSearch,
} from "./useEditor";
import { useLinkedBooks } from "./useLinkedBooks";

/** The card in the document's data, and the lorebooks it links. */
const cardOf = (data: Json) => ({
  card: data.card as RawCard,
  lorebooks: asList(data.lorebooks) as number[],
});

/** The post and its card as they are now. */
async function readBase(
  client: QueryClient,
  id: number,
  fields: string,
  withCard: boolean,
  signal?: AbortSignal,
): Promise<Base> {
  const { post, document } = await readRaw(client, id, fields, withCard, signal);
  return {
    post,
    document: document && {
      version: document.version,
      ...cardOf(document.data),
    },
  };
}

/** Every text of the card that has a preview: where its pictures are named. */
function previewed(draft: CardDraft | null): string[] {
  return draft
    ? [
        ...Object.values(draft.texts),
        ...[...draft.greetings, ...draft.groupGreetings].map((one) => one.text),
        draft.note.prompt,
      ].filter(Boolean)
    : [];
}

function NoteFields({
  note,
  onChange,
}: {
  note: NoteDraft;
  onChange(part: Partial<NoteDraft>): void;
}) {
  const id = useId();
  return (
    <div className="flex flex-col gap-3">
      <TextEdit
        label="Character's Note"
        value={note.prompt}
        height="short"
        onChange={(prompt) => onChange({ prompt })}
      />
      <div className="flex flex-wrap gap-4">
        <div className="flex w-28 flex-col gap-1.5">
          <label htmlFor={`${id}-depth`} className="font-semibold text-sm">
            Depth
          </label>
          <input
            id={`${id}-depth`}
            type="text"
            inputMode="numeric"
            autoComplete="off"
            value={note.depth}
            onChange={(event) => onChange({ depth: event.target.value })}
            className={FIELD}
          />
        </div>
        <div className="flex w-40 flex-col gap-1.5">
          <label htmlFor={`${id}-role`} className="font-semibold text-sm">
            Role
          </label>
          <Select
            id={`${id}-role`}
            value={note.role}
            onChange={(event) => onChange({ role: event.target.value })}
            className="h-10 text-base md:h-8 md:text-sm"
          >
            {/* the card says something else, which stays until one is chosen */}
            {note.role === "" ? <option value="">Other</option> : null}
            {NOTE_ROLES.map((role) => (
              <option key={role} value={role}>
                {role[0]?.toUpperCase() + role.slice(1)}
              </option>
            ))}
          </Select>
        </div>
      </div>
    </div>
  );
}

/** The site's NSFW tag if the draft's tags have it, under any of its names. */
function nsfwTagsOf(
  draft: string,
  nsfwTag: string,
  known: Base["post"]["tags"] = [],
): string[] {
  const isTag = (name: string) => name.toLowerCase() === nsfwTag.toLowerCase();
  const names = [
    nsfwTag,
    ...(known.find((tag) => tag.names?.some(isTag))?.names ?? []),
  ];
  const has = new Set(draft.toLowerCase().split(/\s+/));
  return names.some((name) => has.has(name.toLowerCase())) ? [nsfwTag] : [];
}

interface ChangedCard {
  card?: RawCard;
  lorebooks?: readonly number[];
}

/** The card and the list of its lorebooks, each if it changed; null when neither did. */
function changedCard(base: Base, draft: Drafts): ChangedCard | null {
  const card =
    base.document && draft.card ? editedCard(base.document.card, draft.card) : null;
  const lorebooks = changedList(base, draft);
  return card || lorebooks
    ? { ...(card ? { card } : {}), ...(lorebooks ? { lorebooks } : {}) }
    : null;
}

interface Unlinking {
  book: number;
  before: Drafts;
  after: Drafts;
}

/** Why an edited lorebook can't be saved. */
function BookProblemText({
  problem,
  label,
  onShow,
}: {
  problem: ProblemOfBook;
  label: string;
  onShow(): void;
}) {
  const entry = !problem.entry
    ? ""
    : label === NSFW_LOREBOOK_NAME
      ? ", an entry"
      : `, “${problem.entry.title}”`;
  return (
    <span className="flex flex-wrap items-center gap-x-2">
      <span className="wrap-anywhere min-w-0">
        {label.slice(0, 1).toUpperCase() + label.slice(1)}
        {entry}: {problem.text}
      </span>
      <button
        type="button"
        onClick={onShow}
        className="min-h-10 cursor-pointer px-1 text-link underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-ring md:min-h-0"
      >
        Show
      </button>
    </span>
  );
}

function Editor({
  opened,
  search,
}: {
  opened: OpenedEditor<Restored>;
  search: EditSearch;
}) {
  const { id, kept, fields, postFieldNames, canCreateTags, keyOf } = opened;
  const client = useQueryClient();
  const navigate = useNavigate();
  // the draft's own list, known here before the editor has it
  const [ids, setIds] = useState(opened.initial.draft.lorebooks);
  const linked = useLinkedBooks(ids ?? []);
  const { books, storedDraft } = useCardBooks({
    fields,
    postFieldNames,
    keyOf,
    labelOf: linked.label,
  });
  const focusTags = useLocation({ select: (one) => one.state.focusTags === true });
  const editor = useEditor({
    opened,
    back: placeInList(search),
    read: (signal) =>
      readBase(
        client,
        id,
        postFieldNames,
        opened.initial.base.document !== null,
        signal,
      ),
    draftsOf,
    storedDraft,
    changedOf: changedCard,
    ontoNewest: ({ card, ...list }, newest) => ({
      ...list,
      ...(card ? { card: withAssetsOf(card, newest.card) } : {}),
    }),
    books,
    put: ({ card, lorebooks }, version) =>
      unwrap(
        api.PUT("/modules/cards/post/{post_id}", {
          params: { path: { post_id: String(id) }, query: { fields: postFieldNames } },
          body: { version, card, lorebooks: lorebooks && [...lorebooks] },
        }),
      ),
    refresh: () => [
      // the others that link a lorebook show it too, and the lorebooks their cards
      client.invalidateQueries({ queryKey: ["card"] }),
      client.invalidateQueries({ queryKey: ["lorebook"] }),
      // the pictures the card's texts name say which cards use them
      client.invalidateQueries({
        predicate: ({ queryKey }) =>
          queryKey[0] === "post" && queryKey[2] === "typed-relations",
      }),
    ],
  });
  const { base, draft, setDraft, changed, busy } = editor;
  const newCard = changed?.card;
  const [greeting, setGreeting] = useState<number | null>(null);
  const [images, setImages] = useState(false);
  const [mode] = useTextMode();
  const textView = useTextView();
  const { hidden, reveal } = useNsfwHidden(base.post);
  const namesHidden = useNsfwNamesHidden(base.post);
  // for what isn't in the raw card: where archived pictures are
  const card = useQuery(cardQuery(id)).data;

  if (draft.lorebooks !== ids) {
    setIds(draft.lorebooks);
  }
  const goOn = useLocation({ select: (one) => one.state.goOn });
  const [openBook, setOpenBook] = useState(goOn?.book ?? null);
  const [focusedBook, setFocusedBook] = useState<number | null>(null);
  // an unlinked lorebook can come back until something else is changed
  const [unlinking, setUnlinking] = useState<Unlinking | null>(null);
  const unlinked = unlinking && unlinking.after === draft ? unlinking : null;
  const undoUnlink = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (unlinked) {
      undoUnlink.current?.focus({ preventScroll: true });
    }
  }, [unlinked]);
  // where the open lorebook says what there is to say
  const [notices, setNotices] = useState<HTMLElement | null>(null);

  const raw = base.document?.card ?? null;
  const ofCard = raw && draft.card && newCard ? cardProblem(raw, draft.card) : null;
  const ofBook = ofCard ? null : problemOfBooks(draft, editor.parts);
  const problem =
    ofCard ??
    (ofBook ? (
      <BookProblemText
        problem={ofBook}
        label={linked.label(ofBook.book)}
        onShow={() =>
          openSettings(ofBook.book, {
            tab: ofBook.tab,
            entry: ofBook.index,
            problem: true,
          })
        }
      />
    ) : null);
  const v3 =
    raw && draft.card
      ? needsV3(raw, draft.card)
      : { nickname: false, groupGreetings: false };

  const name = namesHidden ? NSFW_CARD_NAME : base.post.card?.name || `post ${id}`;
  useDocumentTitle(`Edit ${name}`);

  const setCard = useCallback(
    (change: (card: CardDraft) => Partial<CardDraft>) =>
      setDraft((now) =>
        now.card ? { ...now, card: { ...now.card, ...change(now.card) } } : now,
      ),
    [setDraft],
  );
  // what the lorebook editor saved: said once, a reload doesn't say it again
  const [saved, setSaved] = useState<string | null>(null);
  useEffect(() => {
    if (goOn?.saved) {
      setSaved(goOn.saved);
      navigate({
        to: "/posts/$id/edit",
        params: { id: String(id) },
        search,
        state: { goOn: { book: goOn.book } },
        replace: true,
        resetScroll: false,
      });
    }
  }, [goOn, navigate, id, search]);

  // the browser doesn't take the drafts the lorebook editor would open
  const [refused, setRefused] = useState(false);
  /** The lorebook editor, on what is typed here; this history entry goes on with it. */
  const openSettings = async (
    book: number,
    {
      tab = "entries",
      ...entry
    }: { tab?: string; entry?: number; problem?: boolean } = {},
  ) => {
    if (!editor.store()) {
      setRefused(true);
      return;
    }
    const back = { ...search, tab: "lorebooks" };
    await navigate({
      to: "/posts/$id/edit",
      params: { id: String(id) },
      search: back,
      state: { goOn: { book } },
      replace: true,
      resetScroll: false,
    });
    navigate({
      to: "/posts/$id/edit",
      params: { id: String(book) },
      search: { tab },
      state: { fromCard: { id, search: back, ...entry } },
    });
  };

  const focusDone = useCallback(() => setFocusedBook(null), []);
  const setText = (field: TextField, value: string) =>
    setCard(({ texts }) => ({ texts: { ...texts, [field]: value } }));

  const links = useDraftImageLinks({
    postId: id,
    draft: draft.card,
    card,
    kept,
    setCard,
  });

  const styled = mode === "styled";
  const imageMap = useMemo(
    () => new Map([...(card ? buildCardImageMap(card) : []), ...links.pictures]),
    [card, links.pictures],
  );
  const rested = useRested(draft.card);
  const outside = useMemo(
    () => imageHosts(styled ? previewed(rested) : [], imageMap),
    [styled, rested, imageMap],
  );

  const info = useQuery(infoQuery).data;
  const { safety, tags } = draft.post;
  const pictureTarget = useMemo(
    (): PictureTarget => ({
      card: id,
      batch: {
        safety,
        tags: nsfwTagsOf(tags, info?.nsfwTag || DEFAULT_NSFW_TAG, base.post.tags),
      },
      onPicture: links.addPicture,
    }),
    [id, safety, tags, info?.nsfwTag, base.post.tags, links.addPicture],
  );

  const text = (
    field: TextField,
    label: string,
    more: { height?: "tall" | "short"; dialogues?: boolean } = {},
  ) => (
    <TextEdit
      label={label}
      value={draft.card?.texts[field] ?? ""}
      onChange={(value) => setText(field, value)}
      {...more}
    />
  );

  const tabs: EditorTab[] = [];
  if (draft.card) {
    tabs.push({
      id: "notes",
      label: "Creator notes",
      content: text("creator_notes", "Creator notes"),
    });
  }
  tabs.push({
    id: "details",
    label: "Details",
    content: (
      <EditDetails
        texts={draft.card?.texts ?? null}
        onText={setText}
        nameProblem={newCard !== undefined && draft.card?.texts.name.trim() === ""}
        savedAsV3={v3.nickname}
        post={draft.post}
        onPost={(part) =>
          setDraft((now) => ({ ...now, post: { ...now.post, ...part } }))
        }
        fields={fields}
        canCreateTags={canCreateTags}
        knownTags={base.post.tags}
        originalTags={card?.tags ?? []}
        focusTags={focusTags}
      />
    ),
  });
  if (draft.card) {
    const filled = draft.card.greetings.filter((one) => one.text.trim()).length;
    tabs.push(
      {
        id: "description",
        label: "Description",
        content: (
          <div className="flex flex-col gap-5">
            {text("description", "Description")}
            {text("personality", "Personality", { height: "short" })}
            {text("scenario", "Scenario", { height: "short" })}
          </div>
        ),
      },
      {
        id: "greetings",
        label: `Greetings (${filled})`,
        content: (
          <EditGreetings
            lists={draft.card}
            onChange={(part) => setCard(() => part)}
            selected={greeting}
            onSelect={setGreeting}
            savedAsV3={v3.groupGreetings}
          />
        ),
      },
      {
        id: "examples",
        label: "Examples",
        content: text("mes_example", "Example messages", { dialogues: true }),
      },
      {
        id: "prompts",
        label: "Prompts",
        content: (
          <div className="flex flex-col gap-5">
            {text("system_prompt", "System prompt", { height: "short" })}
            {text("post_history_instructions", "Post-history instructions", {
              height: "short",
            })}
            <NoteFields
              note={draft.card.note}
              onChange={(part) =>
                setCard(({ note }) => ({ note: { ...note, ...part } }))
              }
            />
          </div>
        ),
      },
      {
        id: "lorebooks",
        label: `Lorebooks (${draft.lorebooks?.length ?? 0})`,
        content: (
          <EditLorebooks
            ids={draft.lorebooks ?? []}
            linked={linked}
            entryCount={(book) =>
              draft.books.get(book)?.draft.book?.entries?.filter(isEntry).length
            }
            open={openBook}
            onOpen={setOpenBook}
            focused={focusedBook}
            onFocused={focusDone}
            onMove={(book, by) => setDraft((now) => moveBook(now, book, by))}
            onSettings={(book) => openSettings(book)}
            onUnlink={(book) => {
              // what was typed in it stays, as its own draft
              editor.store();
              const after = unlinkBook(draft, book);
              setDraft(after);
              setUnlinking({ book, before: draft, after });
            }}
            onLink={(book) => {
              editor.store();
              setDraft((now) => linkBook(now, book));
              setOpenBook(book);
              setFocusedBook(book);
            }}
          >
            {(book) => (
              <LinkedBook
                key={book}
                id={book}
                cardId={id}
                postFieldNames={postFieldNames}
                draftKey={keyOf(book)}
                edited={draft.books.get(book)}
                setDraft={setDraft}
                busy={busy}
                notices={notices}
                onSettings={(entry) => openSettings(book, { entry })}
              />
            )}
          </EditLorebooks>
        ),
      },
      {
        id: "image-links",
        label: links.count === null ? "Image links" : `Image links (${links.count})`,
        content: raw ? <EditImageLinks links={links} raw={raw} card={card} /> : null,
      },
      {
        id: "other",
        label: "Other data",
        content: raw ? (
          <EditOther
            card={raw}
            edits={draft.card.other}
            onChange={(name, value) =>
              setCard(({ other }) => ({
                other: new Map(other).set(name, otherEdit(raw, name, value)),
              }))
            }
          />
        ) : null,
      },
    );
  }
  const current = tabs.find((one) => one.id === search.tab) ?? tabs[0];

  // the tabs of fields, not of texts beside their preview
  const plain =
    ["details", "image-links", "other"].includes(current?.id ?? "") ||
    (current?.id === "lorebooks" && openBook === null);

  return (
    <>
      <EditorTop
        editor={editor}
        title={`Edit ${name}`}
        what="card"
        problem={problem}
        differences={(newest) =>
          cardDifferences(newest, { ...changed, post: editor.postChanges })
        }
        bookDifferences={{
          read: books.read,
          differences: (book, newest) => {
            const mine = editor.parts.find((part) => part.book === book);
            return bookDifferences(newest, {
              book: (mine?.document ?? null) as Json | null,
              post: mine?.post ?? {},
            });
          },
        }}
      >
        {hidden ? null : (
          <>
            {saved ? (
              <p role="status" className="w-full text-xs">
                {saved}
              </p>
            ) : null}
            {refused && editor.state === "refused" ? (
              <p role="alert" className="w-full text-destructive text-xs">
                This browser can&rsquo;t keep your changes, so the lorebook editor
                can&rsquo;t go on with them. Save them first.
              </p>
            ) : null}
            {unlinked ? (
              <UndoNotice
                button={undoUnlink}
                disabled={busy}
                onUndo={() => {
                  setDraft(unlinked.before);
                  setFocusedBook(unlinked.book);
                }}
              >
                Lorebook unlinked.
              </UndoNotice>
            ) : null}
            <div ref={setNotices} className="contents" />
          </>
        )}
      </EditorTop>

      {hidden ? (
        <HiddenText onReveal={reveal} />
      ) : (
        <TextModeProvider mode={styled ? "styled" : "readable"}>
          <CardImageMapProvider images={imageMap}>
            <CardImages allowed={images}>
              <TextViewProvider value={textView.view}>
                <fieldset disabled={busy} className="min-w-0">
                  <legend className="sr-only">The card</legend>
                  <OutsidePicturesProvider value>
                    <PictureTargetProvider value={pictureTarget}>
                      <EditorTabs
                        id={id}
                        search={search}
                        what="card"
                        tabs={tabs}
                        current={current}
                        aside={plain ? null : <TextViewSwitch {...textView} />}
                      >
                        {raw && isV1Card(raw) && newCard ? (
                          <p
                            role="status"
                            className="pt-2 text-muted-foreground text-xs"
                          >
                            This card is saved as V3.
                          </p>
                        ) : null}
                        {outside.hosts.length > 0 &&
                        !plain &&
                        current?.id !== "lorebooks" &&
                        textView.view !== "write" ? (
                          <div className="border-border border-b py-2.5">
                            <ImagesBar
                              linked={outside}
                              allowed={images}
                              onAllow={() => setImages(true)}
                            />
                          </div>
                        ) : null}
                      </EditorTabs>
                    </PictureTargetProvider>
                  </OutsidePicturesProvider>
                </fieldset>
              </TextViewProvider>
            </CardImages>
          </CardImageMapProvider>
        </TextModeProvider>
      )}
    </>
  );
}

/** The kept edit of the card, and those of the lorebooks edited with it. */
async function restoredWithBooks(
  client: QueryClient,
  id: number,
  /** null: none of the card */
  stored: StoredDraft | null,
  now: Base,
  { keyOf, postFieldNames }: Pick<OpenedEditor<Restored>, "keyOf" | "postFieldNames">,
  /** the lorebook that was open in its own editor since */
  other?: number,
): Promise<Restored> {
  const card: Restored = stored
    ? await restored(stored, now, async (number) => {
        const data = await readRawVersion(id, number);
        return data && cardOf(data);
      })
    : { base: now, draft: draftsOf(now), behind: false, gone: false };
  const ids = new Set([...(stored?.books ?? []), ...(other ? [other] : [])]);
  const books = await restoredBooks(
    [...ids].filter((book) => card.draft.lorebooks?.includes(book)),
    {
      kept: (book) => keptBookDraft(keyOf(book)),
      read: (book) =>
        readBook(client, book, postFieldNames, true).catch((error) => {
          // no longer there, or not for this user
          if ([403, 404].includes(asApiError(error).status)) {
            return null;
          }
          throw error;
        }),
      readVersion: readBookVersion,
    },
  );
  return { ...card, draft: { ...card.draft, books } };
}

/** The editor of a card's texts and details, and of its post's fields, with one Save. */
export function EditCard({ param, id }: { param: string; id: number }) {
  const client = useQueryClient();
  const search = useEditSearch();
  const goOn = useLocation({ select: (one) => one.state.goOn });
  return (
    <OpenEditor
      param={param}
      id={id}
      what="card"
      nameOf={(post) => (post.card ? (post.card.name ?? null) : undefined)}
      hiddenName={NSFW_CARD_NAME}
      back={placeInList(search)}
      read={(fields, withCard, signal) =>
        readBase(client, id, fields, withCard, signal)
      }
      draftsOf={draftsOf}
      keptDraft={keptDraft}
      restored={(stored, now, opened) =>
        restoredWithBooks(client, id, stored, now, opened, goOn?.book)
      }
      goOn={goOn !== undefined}
      alongWith={(stored) => stored.books ?? []}
    >
      {(opened) => <Editor opened={opened} search={search} />}
    </OpenEditor>
  );
}

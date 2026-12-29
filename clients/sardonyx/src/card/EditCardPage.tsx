import {
  type QueryClient,
  queryOptions,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import {
  Link,
  Navigate,
  useBlocker,
  useLocation,
  useNavigate,
  useParams,
  useSearch,
} from "@tanstack/react-router";
import { type ReactNode, useCallback, useId, useMemo, useRef, useState } from "react";
import { api } from "@/api/client";
import { asApiError, unwrap } from "@/api/errors";
import { infoQuery, useHasCards } from "@/app/info";
import {
  HiddenText,
  NSFW_CARD_NAME,
  useNsfwHidden,
  useNsfwNamesHidden,
} from "@/app/nsfw";
import { usePrivileges } from "@/app/privileges";
import { useDocumentTitle } from "@/app/title";
import { useAuth } from "@/auth/AuthProvider";
import { ApiErrorMessage } from "@/components/ApiErrorMessage";
import { Select } from "@/components/Select";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useRested } from "@/lib/rested";
import {
  changes,
  draftOf,
  type EditField,
  editableFields,
  listed,
  savedPost,
} from "@/post/edit";
import { isConflict } from "@/post/PostActions";
import { cardQuery, type Post, postFields, postQuery } from "@/post/queries";
import { type EditSearch, placeInList } from "@/post/search";
import { CardImageMapProvider, TextModeProvider, useTextMode } from "@/text/CardText";
import { CardImages, ImagesBar } from "@/text/StyledFrame";
import { imageHosts } from "@/text/styled";
import { DOCUMENT_EDIT_PRIVILEGE } from "@/versions/RestoreControl";
import { buildCardImageMap } from "./CardViewer";
import { ConflictDialog } from "./ConflictDialog";
import {
  type Base,
  draftKey,
  draftsOf,
  dropDraft,
  keptDraft,
  type RawCard,
  type Restored,
  restored,
  type StoredDraft,
} from "./drafts";
import { EditDetails, FIELD } from "./EditDetails";
import { EditGreetings } from "./EditGreetings";
import { EditImageLinks, useDraftImageLinks } from "./EditImageLinks";
import { EditOther } from "./EditOther";
import {
  type CardDraft,
  cardProblem,
  editedCard,
  isV1Card,
  NOTE_ROLES,
  type NoteDraft,
  needsV3,
  otherEdit,
  parseExact,
  type TextField,
  withAssetsOf,
} from "./editing";
import {
  OutsidePicturesProvider,
  TextEdit,
  TextViewProvider,
  TextViewSwitch,
  useTextView,
} from "./TextEdit";
import { useKeptDraft } from "./useKeptDraft";

/** The post and its document as they are now. */
async function readBase(
  client: QueryClient,
  id: number,
  fields: string,
  withCard: boolean,
  signal?: AbortSignal,
): Promise<Base> {
  const [post, document] = await Promise.all([
    client.fetchQuery({ ...postQuery(id, fields), staleTime: 0 }),
    withCard
      ? unwrap(
          api.GET("/post/{post_id}/document", {
            params: { path: { post_id: id } },
            // read here: large whole numbers in it are kept to the digit
            parseAs: "text",
            signal,
          }),
        )
      : null,
  ]);
  if (document === null) {
    return { post, document: null };
  }
  const { version, data } = parseExact(document) as {
    version: number;
    data: { card: RawCard };
  };
  return { post, document: { version, card: data.card } };
}

/** Read anew each time the page opens, and never again behind the edit. */
function baseQuery(client: QueryClient, id: number, fields: string, withCard: boolean) {
  return queryOptions({
    queryKey: ["edit-card", id, fields, withCard],
    queryFn: ({ signal }) => readBase(client, id, fields, withCard, signal),
    gcTime: 0,
    staleTime: Number.POSITIVE_INFINITY,
    refetchOnMount: "always",
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    // the card is compared and sent as it was parsed
    structuralSharing: false,
  });
}

/** The raw card of an older version; null when it was pruned. */
async function readVersion(id: number, number: number): Promise<RawCard | null> {
  try {
    const version = await unwrap(
      api.GET("/post/{post_id}/document-version/{number}", {
        params: { path: { post_id: id, number } },
        parseAs: "text",
      }),
    );
    return (parseExact(version) as { data: { card: RawCard } }).data.card;
  } catch (error) {
    if (asApiError(error).status === 404) {
      return null;
    }
    throw error;
  }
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

const KEEPING = {
  kept: "Draft kept in this browser",
  waiting: "Unsaved changes",
  refused: "Draft can\u2019t be kept in this browser",
} as const;

const DATE = new Intl.DateTimeFormat("en", { dateStyle: "medium", timeStyle: "short" });

const BAR_BUTTON = "h-10 px-3 md:h-7 md:text-xs";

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

interface EditorProps {
  id: number;
  initial: Restored;
  /** `initial` is a draft that was kept */
  kept: boolean;
  /** where the draft is kept */
  draftKey: string;
  fields: readonly EditField[];
  postFieldNames: string;
  canCreateTags: boolean;
  search: EditSearch;
}

function Editor({
  id,
  initial,
  kept,
  draftKey: key,
  fields,
  postFieldNames,
  canCreateTags,
  search,
}: EditorProps) {
  const client = useQueryClient();
  const navigate = useNavigate();
  const focusTags = useLocation({ select: (one) => one.state.focusTags === true });
  const [base, setBase] = useState(initial.base);
  const [draft, setDraft] = useState(initial.draft);
  // what a restored draft was made on, against what the site has
  const [{ behind, gone }, setPlace] =
    useState<Pick<Restored, "behind" | "gone">>(initial);
  // the post's fields that were saved when the card then was not
  const [savedPart, setSavedPart] = useState<string | null>(null);
  const [greeting, setGreeting] = useState<number | null>(null);
  const [images, setImages] = useState(false);
  const [mode] = useTextMode();
  const textView = useTextView();
  const { hidden, reveal } = useNsfwHidden(base.post);
  const namesHidden = useNsfwNamesHidden(base.post);
  // for what isn't in the raw card: where archived pictures are
  const card = useQuery(cardQuery(id)).data;

  const raw = base.document?.card ?? null;
  const postChanges = useMemo(
    () => changes(base.post, draft.post, fields),
    [base.post, draft.post, fields],
  );
  const newCard = useMemo(
    () => (raw && draft.card ? editedCard(raw, draft.card) : null),
    [raw, draft.card],
  );
  const postChanged = Object.keys(postChanges).length > 0;
  const dirty = postChanged || newCard !== null;
  const problem = raw && draft.card && newCard ? cardProblem(raw, draft.card) : null;
  const v3 =
    raw && draft.card
      ? needsV3(raw, draft.card)
      : { nickname: false, groupGreetings: false };

  const name = namesHidden ? NSFW_CARD_NAME : base.post.card?.name || `post ${id}`;
  useDocumentTitle(`Edit ${name}`);

  const keeping = useKeptDraft(key, { base, draft }, dirty, kept);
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

  const start = (from: Base) => {
    setBase(from);
    setDraft(draftsOf(from));
    setSavedPart(null);
    setPlace({ behind: false, gone: false });
  };

  const save = useMutation({
    /** `onNewest`: over what the site has now, not over what was read. */
    mutationFn: async ({ onNewest }: { onNewest: boolean }) => {
      let on = base;
      let sentCard = newCard;
      if (onNewest) {
        on = await readBase(client, id, postFieldNames, raw !== null);
        if (sentCard && on.document) {
          sentCard = withAssetsOf(sentCard, on.document.card);
        }
      }
      if (postChanged) {
        setSavedPart(null);
        const post = await unwrap(
          api.PUT("/post/{post_id}", {
            params: {
              path: { post_id: String(id) },
              query: { fields: postFieldNames },
            },
            body: { version: on.post.version ?? 0, ...postChanges },
          }),
        );
        savedPost(client, post, postChanges);
        // saved: if the card now fails, only the card is left to send
        const left = {
          base: { ...base, post },
          draft: { ...draft, post: draftOf(post) },
        };
        setBase(left.base);
        setDraft(left.draft);
        if (sentCard) {
          // at once: the page may have been left meanwhile
          keeping.replace(left);
        }
        setSavedPart(listed(Object.keys(postChanges)));
      }
      if (!sentCard || !on.document) {
        return "Saved.";
      }
      const saved = await unwrap(
        api.PUT("/modules/cards/post/{post_id}", {
          params: { path: { post_id: String(id) }, query: { fields: postFieldNames } },
          body: { version: on.document.version, card: sentCard },
        }),
      );
      if (saved.post) {
        savedPost(client, saved.post);
      }
      return `Saved as version ${saved.version}.`;
    },
    onSuccess: () => {
      keeping.finish();
      return Promise.all([
        client.invalidateQueries({ queryKey: ["post", id] }),
        client.invalidateQueries({ queryKey: ["card", id] }),
        client.invalidateQueries({ queryKey: ["lorebook", id] }),
        client.invalidateQueries({ queryKey: ["posts"] }),
        // the pictures the card's texts name say which cards use them
        client.invalidateQueries({
          predicate: ({ queryKey }) =>
            queryKey[0] === "post" && queryKey[2] === "typed-relations",
        }),
      ]);
    },
  });

  // the saves that met a newer version, counted while the dialog is open
  const [conflict, setConflict] = useState<number | null>(null);
  const saveButton = useRef<HTMLButtonElement>(null);
  const submit = (onNewest: boolean) =>
    save.mutate(
      { onNewest },
      {
        onError: (error) =>
          setConflict((now) => (isConflict(error) ? (now ?? 0) + 1 : null)),
        // not called when the page was left meanwhile
        onSuccess: (saved) =>
          navigate({
            to: "/posts/$id",
            params: { id: String(id) },
            search: placeInList(search),
            replace: true,
            ignoreBlocker: true,
            state: { saved },
          }),
      },
    );

  const discardMine = useMutation({
    mutationFn: () => readBase(client, id, postFieldNames, raw !== null),
    onSuccess: (newest) => {
      start(newest);
      save.reset();
      setConflict(null);
    },
  });

  const busy = save.isPending || discardMine.isPending;

  const setCard = useCallback(
    (change: (card: CardDraft) => Partial<CardDraft>) =>
      setDraft((now) =>
        now.card ? { ...now, card: { ...now.card, ...change(now.card) } } : now,
      ),
    [],
  );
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
  const hosts = useMemo(
    () => (styled ? imageHosts(previewed(rested), imageMap) : []),
    [styled, rested, imageMap],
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

  const tabs: { id: string; label: string; content: ReactNode }[] = [];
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
        nameProblem={newCard !== null && draft.card?.texts.name.trim() === ""}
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
  const plain = ["details", "image-links", "other"].includes(current?.id ?? "");

  const partly = savedPart
    ? `Saved: ${savedPart}. Not saved: the card. What you typed is still here.`
    : null;

  return (
    <>
      <div className="sticky top-0 z-30 -mx-4 flex flex-wrap items-center gap-x-3 gap-y-1.5 border-border border-b bg-background px-4 py-2">
        <div className="flex min-w-0 flex-1 basis-60 items-baseline gap-2">
          <h1 className="min-w-0 truncate font-semibold text-base">Edit {name}</h1>
          <span role="status" className="shrink-0 text-muted-foreground text-xs">
            {dirty ? KEEPING[keeping.state] : "No changes"}
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <Button asChild variant="ghost" className={BAR_BUTTON}>
            <Link
              to="/posts/$id"
              params={{ id: String(id) }}
              search={placeInList(search)}
            >
              Back to card
            </Link>
          </Button>
          <Button
            type="button"
            variant="outline"
            className={BAR_BUTTON}
            disabled={!dirty || busy}
            onClick={() => {
              if (!window.confirm("Discard your changes?")) {
                return;
              }
              if (behind) {
                // the base is an old version: go on from the newest
                discardMine.mutate();
              } else {
                setDraft(draftsOf(base));
                setSavedPart(null);
                save.reset();
              }
            }}
          >
            Discard changes
          </Button>
          <Button
            ref={saveButton}
            type="button"
            className={BAR_BUTTON}
            disabled={!dirty || busy || problem !== null}
            onClick={() => submit(false)}
          >
            {save.isPending ? "Saving…" : "Save"}
          </Button>
        </div>
        {gone ? (
          <p role="status" className="w-full text-xs">
            The version these changes were made on is gone. Saving replaces the same
            fields of the newest version.
          </p>
        ) : null}
        {problem ? (
          <p role="alert" className="w-full text-destructive text-xs">
            {problem}
          </p>
        ) : null}
        {/* in the bar, so that it is seen wherever the page is scrolled to */}
        {conflict === null && (save.isError || discardMine.isError) ? (
          <div className="flex max-h-[50vh] w-full flex-col gap-2 overflow-auto">
            {save.isError ? (
              <>
                <ApiErrorMessage error={save.error} />
                {partly ? <p>{partly}</p> : null}
              </>
            ) : null}
            {discardMine.isError ? <ApiErrorMessage error={discardMine.error} /> : null}
          </div>
        ) : null}
      </div>

      {conflict !== null ? (
        <ConflictDialog
          id={id}
          attempt={conflict}
          readNewest={(signal) =>
            readBase(client, id, postFieldNames, raw !== null, signal)
          }
          mine={{ card: newCard, post: postChanges }}
          saved={partly ?? "Nothing was saved. Everything you typed is still here."}
          busy={busy}
          canSave={problem === null}
          error={discardMine.error}
          onSave={() => submit(true)}
          onKeep={() => {
            setConflict(null);
            save.reset();
            discardMine.reset();
          }}
          onDiscard={() => discardMine.mutate()}
          returnFocus={() => saveButton.current?.focus()}
        />
      ) : null}

      {hidden ? (
        <HiddenText onReveal={reveal} />
      ) : (
        <TextModeProvider mode={styled ? "styled" : "readable"}>
          <CardImageMapProvider images={imageMap}>
            <CardImages allowed={images}>
              <TextViewProvider value={textView.view}>
                <fieldset disabled={busy} className="min-w-0">
                  <legend className="sr-only">The card</legend>
                  <Tabs
                    value={current?.id}
                    onValueChange={(tab) =>
                      navigate({
                        to: "/posts/$id/edit",
                        params: { id: String(id) },
                        search: { ...search, tab },
                        replace: true,
                        resetScroll: false,
                      })
                    }
                    className="min-w-0"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 border-border border-b pb-1.5">
                      <TabsList
                        aria-label="Parts of the card"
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
                      {plain ? null : <TextViewSwitch {...textView} />}
                    </div>
                    {raw && isV1Card(raw) && newCard ? (
                      <p role="status" className="pt-2 text-muted-foreground text-xs">
                        This card is saved as V3.
                      </p>
                    ) : null}
                    {hosts.length > 0 && !plain && textView.view !== "write" ? (
                      <div className="border-border border-b py-2.5">
                        <ImagesBar
                          hosts={hosts}
                          allowed={images}
                          onAllow={() => setImages(true)}
                        />
                      </div>
                    ) : null}
                    <OutsidePicturesProvider value>
                      {tabs.map((one) => (
                        <TabsContent key={one.id} value={one.id} className="pt-3 pb-6">
                          {one.content}
                        </TabsContent>
                      ))}
                    </OutsidePicturesProvider>
                  </Tabs>
                </fieldset>
              </TextViewProvider>
            </CardImages>
          </CardImageMapProvider>
        </TextModeProvider>
      )}
    </>
  );
}

/** Unsaved changes were kept: go on with them, or not. Nothing of them is shown. */
function KeptDraft({
  id,
  post,
  time,
  onKeep,
  onDiscard,
}: {
  id: number;
  post: Post;
  time: number;
  onKeep(): Promise<void>;
  onDiscard(): void;
}) {
  const name = useNsfwNamesHidden(post) ? NSFW_CARD_NAME : post.card?.name;
  const title = `Edit ${name || `post ${id}`}`;
  useDocumentTitle(title);
  const keep = useMutation({ mutationFn: onKeep });
  return (
    <>
      <h1 className="pt-2 font-semibold text-base">{title}</h1>
      <p className="text-sm">
        You have unsaved changes from{" "}
        <time dateTime={new Date(time).toISOString()}>{DATE.format(time)}</time>.
      </p>
      {keep.isError ? <ApiErrorMessage error={keep.error} /> : null}
      <div className="flex flex-wrap gap-1.5">
        <Button
          type="button"
          className={BAR_BUTTON}
          disabled={keep.isPending}
          onClick={() => keep.mutate()}
        >
          Keep editing
        </Button>
        <Button
          type="button"
          variant="outline"
          className={BAR_BUTTON}
          disabled={keep.isPending}
          onClick={onDiscard}
        >
          Discard them
        </Button>
      </div>
    </>
  );
}

const untouched = (base: Base): Restored => ({
  base,
  draft: draftsOf(base),
  behind: false,
  gone: false,
});

/** The editor once the card is read, or why there is none. */
function EditCard({ param, id }: { param: string; id: number }) {
  const search = useSearch({ from: "/posts/$id/edit" });
  const valid = Number.isSafeInteger(id) && id > 0;
  const client = useQueryClient();
  const info = useQuery(infoQuery);
  const hasCards = useHasCards();
  const can = usePrivileges();
  const fields = editableFields(can);
  const canEditCard = can?.(DOCUMENT_EDIT_PRIVILEGE) ?? false;
  const canEdit = canEditCard || fields.length > 0;
  const names = postFields(hasCards);
  // Once open, the editor stays as it is: a login that ends meanwhile must
  // not take what was typed with it.
  const [open, setOpen] = useState<Omit<EditorProps, "id" | "search"> | null>(null);
  // the draft kept from before, until it is chosen or discarded
  const [offer, setOffer] = useState<StoredDraft | null>(null);
  const { user } = useAuth();
  const base = useQuery({
    ...baseQuery(client, id, names, canEditCard),
    enabled: valid && hasCards && canEdit && open === null,
  });
  useDocumentTitle(valid ? `Edit post ${id}` : null);

  const back = (
    <Link
      to="/posts/$id"
      params={{ id: param }}
      search={placeInList(search)}
      className="inline-flex min-h-10 items-center self-start text-link underline-offset-4 hover:underline md:min-h-0"
    >
      Back to card
    </Link>
  );

  if (open && offer) {
    return (
      <>
        <KeptDraft
          id={id}
          post={open.initial.base.post}
          time={offer.time}
          onKeep={async () => {
            const initial = await restored(offer, open.initial.base, (number) =>
              readVersion(id, number),
            );
            setOpen({ ...open, initial, kept: true });
            setOffer(null);
          }}
          onDiscard={() => {
            dropDraft(open.draftKey);
            setOffer(null);
          }}
        />
        {back}
      </>
    );
  }
  if (open) {
    return <Editor {...open} id={id} search={search} />;
  }
  if (!valid || (info.data && !hasCards) || (base.data && !base.data.post.card)) {
    return (
      <Navigate
        to="/posts/$id"
        params={{ id: param }}
        search={placeInList(search)}
        replace
      />
    );
  }
  if (can && base.data) {
    // the account it is opened as, also when the login ends meanwhile
    const key = draftKey(id, user);
    setOffer(keptDraft(key));
    setOpen({
      initial: untouched(base.data),
      kept: false,
      draftKey: key,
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
        <p>Your rank can&rsquo;t change anything on this card.</p>
      ) : (
        <p className="text-muted-foreground">Loading the card…</p>
      )}
      {back}
    </>
  );
}

/** `/posts/$id/edit`: a card's texts and details, and its post's fields, with one Save. */
export function EditCardPage() {
  const { id: param } = useParams({ from: "/posts/$id/edit" });
  return (
    <main className="flex flex-col gap-2 px-4 pb-4 text-sm md:text-xs">
      <EditCard key={param} param={param} id={Number(param)} />
    </main>
  );
}

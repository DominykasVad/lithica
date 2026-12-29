import { type QueryClient, useQuery, useQueryClient } from "@tanstack/react-query";
import { useLocation, useParams } from "@tanstack/react-router";
import { useCallback, useId, useMemo, useState } from "react";
import { api } from "@/api/client";
import { unwrap } from "@/api/errors";
import {
  HiddenText,
  NSFW_CARD_NAME,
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
import { buildCardImageMap } from "./CardViewer";
import { cardDifferences } from "./cardDifferences";
import {
  type Base,
  type Drafts,
  draftsOf,
  keptDraft,
  type RawCard,
  type Restored,
  restored,
  storedDraft,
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
  type TextField,
  withAssetsOf,
} from "./editing";
import { readRaw, readRawVersion } from "./rawDocument";
import {
  OutsidePicturesProvider,
  TextEdit,
  TextViewProvider,
  TextViewSwitch,
  useTextView,
} from "./TextEdit";
import {
  type EditorTab,
  EditorTabs,
  EditorTop,
  OpenEditor,
  type OpenedEditor,
  useEditor,
  useEditSearch,
} from "./useEditor";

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
      card: document.data.card as RawCard,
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

/** The card to save, or null when nothing of it changed. */
const changedCard = (base: Base, draft: Drafts) =>
  base.document && draft.card ? editedCard(base.document.card, draft.card) : null;

function Editor({
  opened,
  search,
}: {
  opened: OpenedEditor<Restored>;
  search: EditSearch;
}) {
  const { id, kept, fields, postFieldNames, canCreateTags } = opened;
  const client = useQueryClient();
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
    ontoNewest: (card, newest) => withAssetsOf(card, newest.card),
    put: (card, version) =>
      unwrap(
        api.PUT("/modules/cards/post/{post_id}", {
          params: { path: { post_id: String(id) }, query: { fields: postFieldNames } },
          body: { version, card },
        }),
      ),
    refresh: () => [
      client.invalidateQueries({ queryKey: ["card", id] }),
      client.invalidateQueries({ queryKey: ["lorebook", id] }),
      // the pictures the card's texts name say which cards use them
      client.invalidateQueries({
        predicate: ({ queryKey }) =>
          queryKey[0] === "post" && queryKey[2] === "typed-relations",
      }),
    ],
  });
  const { base, draft, setDraft, changed: newCard, busy } = editor;
  const [greeting, setGreeting] = useState<number | null>(null);
  const [images, setImages] = useState(false);
  const [mode] = useTextMode();
  const textView = useTextView();
  const { hidden, reveal } = useNsfwHidden(base.post);
  const namesHidden = useNsfwNamesHidden(base.post);
  // for what isn't in the raw card: where archived pictures are
  const card = useQuery(cardQuery(id)).data;

  const raw = base.document?.card ?? null;
  const problem = raw && draft.card && newCard ? cardProblem(raw, draft.card) : null;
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

  return (
    <>
      <EditorTop
        editor={editor}
        title={`Edit ${name}`}
        what="card"
        problem={problem}
        differences={(newest) =>
          cardDifferences(newest, { card: newCard, post: editor.postChanges })
        }
      />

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
                    <EditorTabs
                      id={id}
                      search={search}
                      what="card"
                      tabs={tabs}
                      current={current}
                      aside={plain ? null : <TextViewSwitch {...textView} />}
                    >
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
                    </EditorTabs>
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

/** The editor of a card's texts and details, and of its post's fields, with one Save. */
export function EditCard({ param, id }: { param: string; id: number }) {
  const client = useQueryClient();
  const search = useEditSearch();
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
      restored={(stored, now) =>
        restored(stored, now, async (number) => {
          const data = await readRawVersion(id, number);
          return data && (data.card as RawCard);
        })
      }
    >
      {(opened) => <Editor opened={opened} search={search} />}
    </OpenEditor>
  );
}

/** `/posts/$id/edit` */
export function EditCardPage() {
  const { id: param } = useParams({ from: "/posts/$id/edit" });
  return (
    <main className="flex flex-col gap-2 px-4 pb-4 text-sm md:text-xs">
      <EditCard key={param} param={param} id={Number(param)} />
    </main>
  );
}

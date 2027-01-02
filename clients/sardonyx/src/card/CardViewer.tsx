import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { ArrowLeft, ArrowRight, ChevronDown, ChevronRight } from "lucide-react";
import { type ReactNode, useEffect, useId, useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  type Card,
  type CardVersion,
  type ImageLinksAnswer,
  type TypedRelation,
  typedRelationsQuery,
} from "@/post/queries";
import { forCardPicture, type PostSearch } from "@/post/search";
import {
  type CardImageMap,
  CardImageMapProvider,
  CardText,
  CopyTextButton,
  EMPTY_IMAGE_MAP,
  examples,
  type TextMode,
  TextModeProvider,
  useCurrentTextMode,
} from "@/text/CardText";
import { CardImages, ImagesBar } from "@/text/StyledFrame";
import { imageHosts } from "@/text/styled";
import { CardImageLinksTab } from "./CardImageLinksTab";
import { CardImagesTab, groupImages } from "./CardImagesTab";
import { EntryRow } from "./EntryRow";
import { greetingName, groupGreetingName } from "./greetings";
import { cardTexts, countsOf, formatNumber, notePlacement } from "./lorebook";
import { clearReturnImage } from "./returnImage";
import { useImageLinksRun } from "./useImageLinks";

// how many lorebook entries the tab shows before the lorebook page
const PREVIEW_ENTRIES = 20;

const blank = (text: string | undefined) => !text?.trim();

interface Greeting {
  title: string;
  text: string;
  groupOnly: boolean;
}

/**
 * The greetings of a card that are not empty: its first message, the
 * alternate ones, then those for group chats only.
 */
export function greetingsOf(card: Card | CardVersion): Greeting[] {
  return [
    ...[card.firstMessage ?? "", ...(card.alternateGreetings ?? [])].map(
      (text, place) => ({ title: greetingName(place), text, groupOnly: false }),
    ),
    ...(card.groupOnlyGreetings ?? []).map((text, place) => ({
      title: groupGreetingName(place),
      text,
      groupOnly: true,
    })),
  ].filter((greeting) => !blank(greeting.text));
}

export interface Tab {
  id: string;
  label: string;
}

/**
 * Resolve a site-relative `contentUrl` (such as `data/posts/...` when the
 * server's `data_url` has no leading slash) to a root-relative path so it
 * loads from `/posts/<id>` as well as inside the styled frame.
 */
function normalizeContentUrl(contentUrl: string): string {
  const trimmed = contentUrl.trim();
  if (trimmed.startsWith("/") || /^[a-z][a-z0-9+.-]*:/i.test(trimmed)) {
    return trimmed;
  }
  return `/${trimmed}`;
}

const EMBEDDED_PREFIX = /^embedd?ed:\/\//i;

/**
 * Per-card map from card-text URL to the site's `contentUrl`, covering
 * archived image links, visible `lithica:post/<id>` image references, and
 * current-file CHARX `embeded://` / `embedded://` images.
 * Version views get an empty map.
 */
export function buildCardImageMap(
  card: Card | CardVersion | ImageLinksAnswer,
  isVersion = false,
): CardImageMap {
  if (isVersion) {
    return EMPTY_IMAGE_MAP;
  }
  const map = new Map<string, string>();
  if ("images" in card) {
    for (const image of card.images ?? []) {
      if (
        !image.uri ||
        !image.post?.contentUrl ||
        !image.post.mimeType?.startsWith("image/")
      ) {
        continue;
      }
      const match = EMBEDDED_PREFIX.exec(image.uri);
      if (!match) {
        continue;
      }
      const path = image.uri.slice(match[0].length);
      if (!path) {
        continue;
      }
      const url = normalizeContentUrl(image.post.contentUrl);
      map.set(`embeded://${path}`, url);
      map.set(`embedded://${path}`, url);
    }
  }
  if ("links" in card) {
    for (const link of card.links ?? []) {
      if (
        link.status === "archived" &&
        link.url &&
        link.post?.contentUrl &&
        link.post.mimeType?.startsWith("image/")
      ) {
        map.set(link.url, normalizeContentUrl(link.post.contentUrl));
      }
    }
  }
  if ("references" in card) {
    for (const ref of card.references ?? []) {
      if (
        ref.id != null &&
        ref.post?.contentUrl &&
        ref.post.mimeType?.startsWith("image/")
      ) {
        map.set(`lithica:post/${ref.id}`, normalizeContentUrl(ref.post.contentUrl));
      }
    }
  }
  return map;
}

/** The tabs this card has something for, in their order. */
export function tabsOf(
  card: Card | CardVersion,
  imageCount = 0,
  versionCount = 0,
  isVersion = false,
): Tab[] {
  const greetings = greetingsOf(card).length;
  const entries = card.lorebook?.entries?.length ?? 0;
  const books = card.lorebooks?.length ?? 0;
  const linkCount = isVersion
    ? 0
    : ("links" in card ? (card.links?.length ?? 0) : 0) +
      ("references" in card ? (card.references?.length ?? 0) : 0);
  const untrackedLinks =
    !isVersion && "untrackedLinks" in card ? (card.untrackedLinks ?? 0) : 0;
  const tabs: [Tab, boolean][] = [
    [
      { id: "overview", label: "Overview" },
      [card.creatorNotes, card.description, card.personality, card.scenario].some(
        (one) => !blank(one),
      ),
    ],
    [{ id: "greetings", label: `Greetings (${greetings})` }, greetings > 0],
    [{ id: "examples", label: "Examples" }, !blank(card.exampleMessages)],
    [
      { id: "prompts", label: "Prompts" },
      [
        card.systemPrompt,
        card.postHistoryInstructions,
        card.characterNote?.prompt,
      ].some((one) => !blank(one)),
    ],
    [{ id: "lorebook", label: `Lorebook (${entries})` }, entries > 0 || books > 0],
    [{ id: "images", label: `Images (${imageCount})` }, imageCount > 0],
    [
      { id: "image-links", label: `Image links (${linkCount})` },
      !isVersion && (linkCount > 0 || untrackedLinks > 0),
    ],
    [{ id: "versions", label: `Versions (${versionCount})` }, versionCount > 0],
  ];
  return tabs.filter(([, shown]) => shown).map(([tab]) => tab);
}

function Section({
  title,
  below,
  action,
  children,
}: {
  title: string;
  /** a small line below the title */
  below?: string;
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="flex flex-col gap-1.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-semibold text-base md:text-sm">{title}</h2>
        {action}
      </div>
      {below ? (
        <p className="text-muted-foreground text-sm md:text-xs">{below}</p>
      ) : null}
      {children}
    </section>
  );
}

/**
 * Fields of the card under their titles (and a small line, if there is one),
 * those that are not empty.
 */
function Fields({
  fields,
}: {
  fields: [title: string, text: string | undefined, below?: string][];
}) {
  const mode = useCurrentTextMode();
  return (
    <div className="flex flex-col gap-5">
      {fields
        .filter(([, text]) => !blank(text))
        .map(([title, text, below]) => (
          <Section
            key={title}
            title={title}
            below={below}
            action={
              mode === "source" ? (
                <CopyTextButton text={text ?? ""} label={`Copy ${title}`} />
              ) : undefined
            }
          >
            <CardText
              text={text ?? ""}
              className="text-base leading-relaxed md:text-sm md:leading-relaxed"
            />
          </Section>
        ))}
    </div>
  );
}

/**
 * A text of the card under its title and size, folded until opened. A folded
 * text is not rendered: no frame is made and none of its pictures asked for.
 */
function FoldedField({
  title,
  text,
  open,
  onToggle,
}: {
  title: string;
  text: string;
  open: boolean;
  onToggle(): void;
}) {
  const id = useId();
  const mode = useCurrentTextMode();
  const Chevron = open ? ChevronDown : ChevronRight;
  return (
    <section className="border-border border-t">
      <h2>
        <button
          type="button"
          aria-expanded={open}
          aria-controls={id}
          onClick={onToggle}
          className="flex min-h-11 w-full cursor-pointer items-center gap-2 px-1.5 py-1.5 text-left hover:bg-muted/50 focus-visible:outline-2 focus-visible:outline-ring md:min-h-[30px] md:py-1"
        >
          <Chevron aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
          <span className="font-semibold text-base md:text-sm">{title}</span>{" "}
          <span className="ml-auto shrink-0 text-muted-foreground text-xs tabular-nums">
            {formatNumber(text.length)} chars
          </span>
        </button>
      </h2>
      {open ? (
        <div id={id} className="flex flex-col gap-2 pt-1 pb-4">
          {mode === "source" ? (
            <div className="flex justify-end">
              <CopyTextButton text={text} label={`Copy ${title}`} />
            </div>
          ) : null}
          <CardText
            text={text}
            className="text-base leading-relaxed md:text-sm md:leading-relaxed"
          />
        </div>
      ) : null}
    </section>
  );
}

/** What the viewer folded or opened itself, by title; the rest is as it starts. */
type Folds = Readonly<Record<string, boolean>>;

/**
 * The creator notes in full, the card's long texts folded below them. A card
 * without notes starts with the first of those texts open.
 */
function Overview({
  card,
  folds,
  onFold,
}: {
  card: Card | CardVersion;
  folds: Folds;
  onFold(title: string, open: boolean): void;
}) {
  const hasNotes = !blank(card.creatorNotes);
  const texts = [
    { title: "Description", text: card.description ?? "" },
    { title: "Personality", text: card.personality ?? "" },
    { title: "Scenario", text: card.scenario ?? "" },
  ].filter((one) => !blank(one.text));
  return (
    <div className="flex flex-col gap-5">
      {hasNotes ? <Fields fields={[["Creator notes", card.creatorNotes]]} /> : null}
      {texts.length > 0 ? (
        <div className="border-border border-b">
          {texts.map(({ title, text }, index) => {
            const open = folds[title] ?? (!hasNotes && index === 0);
            return (
              <FoldedField
                key={title}
                title={title}
                text={text}
                open={open}
                onToggle={() => onFold(title, !open)}
              />
            );
          })}
        </div>
      ) : null}
      <p className="text-muted-foreground text-sm md:text-xs">
        Placeholders such as <span className="font-mono">{"{{user}}"}</span> are shown
        as the card writes them; the chat program fills them in.
      </p>
    </div>
  );
}

function Greetings({ card }: { card: Card | CardVersion }) {
  const mode = useCurrentTextMode();
  const greetings = greetingsOf(card);
  const [shown, setShown] = useState(0);
  const at = Math.min(shown, greetings.length - 1);
  const greeting = greetings[at];
  if (!greeting) {
    return null;
  }
  const step = (by: number) =>
    setShown((at + by + greetings.length) % greetings.length);
  return (
    <div className="flex flex-col gap-2.5">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="font-semibold text-base md:text-sm">{greeting.title}</h2>
        {greeting.groupOnly ? (
          <span className="text-muted-foreground text-sm md:text-xs">
            Only in group chats
          </span>
        ) : null}
        <span className="text-muted-foreground text-sm md:text-xs">
          {at + 1} of {greetings.length}
        </span>
        {mode === "source" || greetings.length > 1 ? (
          <span className="ml-auto flex flex-wrap items-center gap-1.5">
            {mode === "source" ? (
              <CopyTextButton
                key={at}
                text={greeting.text}
                label={`Copy ${greeting.title}`}
              />
            ) : null}
            {greetings.length > 1 ? (
              <>
                <Button
                  variant="outline"
                  size="icon"
                  aria-label="Previous greeting"
                  className="size-10 border-control-border md:h-[26px] md:w-8"
                  onClick={() => step(-1)}
                >
                  <ArrowLeft />
                </Button>
                <Button
                  variant="outline"
                  size="icon"
                  aria-label="Next greeting"
                  className="size-10 border-control-border md:h-[26px] md:w-8"
                  onClick={() => step(1)}
                >
                  <ArrowRight />
                </Button>
              </>
            ) : null}
          </span>
        ) : null}
      </div>
      <CardText
        text={greeting.text}
        className="text-base leading-relaxed md:text-sm md:leading-relaxed"
      />
    </div>
  );
}

/** Example messages, dialogue by dialogue. */
export function Dialogues({ text }: { text: string }) {
  return (
    <div className="flex flex-col gap-3">
      {examples(text).map((dialogue, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: the dialogues in order
        <div key={i} className="flex flex-col gap-1">
          {/* the marker the card splits them with, shown as it is written */}
          <span className="font-mono text-muted-foreground text-xs">{"<START>"}</span>
          <CardText
            text={dialogue}
            className="rounded-md bg-card px-4 py-3 text-base leading-relaxed md:text-sm md:leading-relaxed"
          />
        </div>
      ))}
    </div>
  );
}

function Examples({ text }: { text: string }) {
  const mode = useCurrentTextMode();
  if (mode === "source") {
    return (
      <Section
        title="Example messages"
        action={<CopyTextButton text={text} label="Copy Example messages" />}
      >
        <CardText text={text} />
      </Section>
    );
  }
  return (
    <Section title="Example messages">
      <Dialogues text={text} />
    </Section>
  );
}

function LorebookTab({ card }: { card: Card | CardVersion }) {
  const lorebook = card.lorebook;
  const books = card.lorebooks ?? [];
  const entries = lorebook?.entries ?? [];
  const [open, setOpen] = useState<ReadonlySet<number>>(new Set());
  const counts = countsOf(entries);
  const facts = [
    `${formatNumber(counts.entries)} entries`,
    `${formatNumber(counts.constant)} always active`,
    `${formatNumber(counts.disabled)} disabled`,
    lorebook?.scanDepth == null ? null : `scan depth ${lorebook.scanDepth}`,
    lorebook?.tokenBudget == null ? null : `token budget ${lorebook.tokenBudget}`,
  ].filter(Boolean);
  const toggle = (index: number) =>
    setOpen((current) => {
      const next = new Set(current);
      if (!next.delete(index)) {
        next.add(index);
      }
      return next;
    });
  const singleBook = books.length === 1 ? books[0] : null;
  return (
    <div className="flex flex-col gap-3.5">
      {books.length > 0 ? (
        <div className="flex flex-col gap-2">
          {books.length > 1 ? (
            <p className="text-muted-foreground text-sm">
              Merged from {books.length} lorebooks, in this order.
            </p>
          ) : null}
          <ol className="flex flex-col gap-1.5">
            {books.map((book) => (
              <li key={book.id} className="flex flex-wrap items-baseline gap-2">
                <Link
                  to="/posts/$id"
                  params={{ id: String(book.id) }}
                  className="font-medium text-link underline-offset-4 hover:underline"
                >
                  {book.name || "Unnamed lorebook"}
                </Link>
                <span className="text-muted-foreground text-sm">
                  {formatNumber(book.entryCount ?? 0)} entries
                </span>
              </li>
            ))}
          </ol>
        </div>
      ) : null}
      <h2 className="font-semibold text-base md:text-sm">
        {lorebook?.name || "Lorebook"}
      </h2>
      <p className="text-muted-foreground">{facts.join(" · ")}</p>
      <div className="border-border border-b">
        {entries.slice(0, PREVIEW_ENTRIES).map((entry, index) => (
          <EntryRow
            // biome-ignore lint/suspicious/noArrayIndexKey: an entry's place is what keys it
            key={index}
            numbered={{ index, entry }}
            open={open.has(index)}
            onToggle={() => toggle(index)}
          />
        ))}
      </div>
      {singleBook ? (
        <Link
          to="/posts/$id"
          params={{ id: String(singleBook.id) }}
          className="font-medium text-link underline-offset-4 hover:underline"
        >
          Open the full lorebook ({formatNumber(entries.length)} entries) →
        </Link>
      ) : null}
    </div>
  );
}

/**
 * The card of a post, a tab for each part of it that has something. The
 * tab is part of the URL; one the card has nothing for shows the first.
 */
export function CardViewer({
  card,
  mode,
  tab,
  onTab,
  cardSearch,
  isVersion = false,
  versionCount = 0,
  versionsPanel,
  currentVersionNumber,
  onReloadVersions,
  relations: passedRelations,
}: {
  card: Card | CardVersion;
  mode: TextMode;
  tab: string | undefined;
  onTab(tab: string): void;
  cardSearch?: PostSearch;
  isVersion?: boolean;
  versionCount?: number;
  versionsPanel?: ReactNode;
  currentVersionNumber?: number;
  onReloadVersions?(): void;
  relations?: readonly TypedRelation[];
}) {
  // the card's pictures load in Styled only when asked, for this card only
  // (the viewer is made anew for another card)
  const [images, setImages] = useState(false);
  // kept here, as a tab's content is gone while another tab is shown
  const [folds, setFolds] = useState<Folds>({});
  // here too: a download goes on while another tab is shown
  const linksRun = useImageLinksRun();
  const imageMap = useMemo(() => buildCardImageMap(card, isVersion), [card, isVersion]);
  const linked = useMemo(() => imageHosts(cardTexts(card), imageMap), [card, imageMap]);
  const fetchedRelations = useQuery({
    ...typedRelationsQuery(card.postId ?? 0),
    enabled: !isVersion && passedRelations === undefined && card.postId != null,
  });
  const relationsSettled =
    isVersion ||
    passedRelations !== undefined ||
    fetchedRelations.isSuccess ||
    fetchedRelations.isError;
  const relationList = passedRelations ?? fetchedRelations.data?.results ?? [];
  const { groups: imageGroups, count: imageCount } = useMemo(
    () =>
      isVersion ? { groups: [], count: 0 } : groupImages(relationList, card.avatar?.id),
    [isVersion, relationList, card.avatar?.id],
  );
  const tabs = tabsOf(card, imageCount, versionCount, isVersion);
  const current = tabs.find((one) => one.id === tab) ?? tabs[0];
  const currentTabId = current?.id;
  const cardPostId = card.postId;

  useEffect(() => {
    if (relationsSettled && currentTabId !== "images" && cardPostId != null) {
      clearReturnImage(cardPostId);
    }
  }, [relationsSettled, currentTabId, cardPostId]);

  const pictureSearch =
    !isVersion && cardPostId != null
      ? forCardPicture(cardPostId, cardSearch ?? {})
      : undefined;

  if (!current) {
    return <p className="py-4 text-muted-foreground">This card has no text to show.</p>;
  }
  return (
    <TextModeProvider mode={mode}>
      <CardImageMapProvider images={imageMap}>
        <CardImages allowed={images}>
          <Tabs value={current.id} onValueChange={onTab} className="min-w-0">
            <TabsList
              aria-label="Card sections"
              className="gap-0.5 border-border border-b px-0 pt-0 pb-1.5"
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
            {mode === "styled" && linked.hosts.length > 0 ? (
              <div className="border-border border-b py-2.5">
                <ImagesBar
                  linked={linked}
                  allowed={images}
                  onAllow={() => setImages(true)}
                />
              </div>
            ) : null}
            <div className="min-w-0 pt-3 pb-6">
              <TabsContent value="overview">
                <Overview
                  card={card}
                  folds={folds}
                  onFold={(title, open) =>
                    setFolds((now) => ({ ...now, [title]: open }))
                  }
                />
              </TabsContent>
              <TabsContent value="greetings">
                <Greetings card={card} />
              </TabsContent>
              <TabsContent value="examples">
                <Examples text={card.exampleMessages ?? ""} />
              </TabsContent>
              <TabsContent value="prompts">
                <Fields
                  fields={[
                    ["System prompt", card.systemPrompt],
                    ["Post-history instructions", card.postHistoryInstructions],
                    [
                      "Character's Note",
                      card.characterNote?.prompt,
                      notePlacement(card),
                    ],
                  ]}
                />
              </TabsContent>
              <TabsContent value="lorebook">
                <LorebookTab card={card} />
              </TabsContent>
              <TabsContent value="images">
                <CardImagesTab
                  groups={imageGroups}
                  cardId={cardPostId}
                  pictureSearch={pictureSearch}
                />
              </TabsContent>
              {!isVersion ? (
                <TabsContent value="image-links">
                  <CardImageLinksTab
                    postId={card.postId ?? 0}
                    card={card as Card}
                    run={linksRun}
                    currentVersionNumber={currentVersionNumber}
                    onReloadVersions={onReloadVersions ?? (() => {})}
                  />
                </TabsContent>
              ) : null}
              <TabsContent value="versions">{versionsPanel}</TabsContent>
            </div>
          </Tabs>
        </CardImages>
      </CardImageMapProvider>
    </TextModeProvider>
  );
}

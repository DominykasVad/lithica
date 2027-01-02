import { useMutation, useQuery } from "@tanstack/react-query";
import {
  Link,
  useLocation,
  useNavigate,
  useParams,
  useSearch,
} from "@tanstack/react-router";
import { ArrowLeft, ArrowRight } from "lucide-react";
import {
  type MouseEvent,
  type ReactNode,
  useEffect,
  useId,
  useMemo,
  useState,
} from "react";
import { API_BASE_URL } from "@/api/client";
import { infoQuery, useModules } from "@/app/info";
import {
  HiddenText,
  NSFW_CARD_NAME,
  NSFW_LOREBOOK_NAME,
  useNsfwHidden,
  useNsfwNamesHidden,
} from "@/app/nsfw";
import { usePrivileges } from "@/app/privileges";
import {
  type Section,
  type SectionPath,
  scopedQuery,
  sectionOfPost,
} from "@/app/sections";
import { useDocumentTitle } from "@/app/title";
import { groupImages } from "@/card/CardImagesTab";
import { CardLightbox, type LightboxState } from "@/card/CardLightbox";
import { CardPictures, hasCardMainMedia } from "@/card/CardPictures";
import { CardViewer } from "@/card/CardViewer";
import { LinkedCards, LorebookParts } from "@/card/LorebookPage";
import { countsOf, formatNumber } from "@/card/lorebook";
import { ApiErrorMessage } from "@/components/ApiErrorMessage";
import { CardsOnly } from "@/components/CardsOnly";
import { Button } from "@/components/ui/button";
import { formatSize } from "@/lib/format";
import { cn } from "@/lib/utils";
import { writeReturnAt } from "@/library/returnAt";
import type { LibrarySearch } from "@/library/search";
import { writeFilter } from "@/search/cardFilters";
import { escapeValue } from "@/search/query";
import { inOrder, swatch } from "@/tags/categories";
import { TextModeSwitch, useTextMode } from "@/text/CardText";
import { isWebUrl } from "@/text/rehype";
import { CardCompare } from "@/versions/CardCompare";
import { LorebookCompare } from "@/versions/LorebookCompare";
import { DOCUMENT_EDIT_PRIVILEGE, RestoreControl } from "@/versions/RestoreControl";
import { useDocumentVersions } from "@/versions/useDocumentVersions";
import { VersionBar } from "@/versions/VersionBar";
import { VersionList } from "@/versions/VersionList";
import { CardExportDialog } from "./CardExportDialog";
import { CardFileDelete } from "./CardFileDelete";
import { CardFileReplace } from "./CardFileReplaceDialog";
import { download, fallbackName } from "./download";
import { DELETE_PRIVILEGE, EDIT_PRIVILEGES, editableFields } from "./edit";
import { MediaPicture } from "./MediaPicture";
import {
  type CardContext,
  neighbourSearch,
  useCardContext,
  useNeighbours,
  usePrefetchNeighbourPosts,
  usePreloadNeighbours,
} from "./neighbours";
import { PostActions } from "./PostActions";
import {
  type Card,
  cardDocumentVersionQuery,
  cardQuery,
  categoriesQuery,
  lorebookDocumentVersionQuery,
  lorebookQuery,
  type Post,
  postFields,
  postQuery,
  typedRelationsQuery,
} from "./queries";
import { ShareLinksDialog, useCanShareLinks } from "./ShareLinks";
import {
  backToCard,
  forCardPicture,
  formatCompare,
  fromLibrary,
  type PostSearch,
  parseCompare,
  placeInBook,
  placeInList,
} from "./search";
import { UsedIn } from "./UsedIn";

// The URLs of the API, which may be relative to the site: resolved against
// where the app is, never against the page.
const SITE = new URL(import.meta.env.BASE_URL, document.baseURI);
const siteUrl = (url: string) => new URL(url, SITE).href;

// where the cards module files a card's creator
const CREATOR_CATEGORY = "creator";

const DATE = new Intl.DateTimeFormat("en", { dateStyle: "medium", timeStyle: "short" });

function formatDate(iso: string | null | undefined): string | null {
  if (!iso) {
    return null;
  }
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? iso : DATE.format(date);
}

/**
 * The post's tags under their categories, in the categories' order: the
 * one list of tags on the page. The default category has no heading.
 */
function TagGroups({
  tags,
  to,
  hideCreators,
}: {
  tags: NonNullable<Post["tags"]>;
  to: SectionPath;
  /** a NSFW card's creator is hidden: the `creator` category is left out */
  hideCreators: boolean;
}) {
  const categories = useQuery(categoriesQuery);
  // in the categories' order once the site has said it (or could not)
  if (categories.isPending) {
    return null;
  }
  const known = inOrder(categories.data?.results);
  const names = [
    ...known.map((category) => category.name ?? ""),
    // a category the site no longer lists, after those it does
    ...new Set(tags.map((tag) => tag.category ?? "")),
  ].filter((name, i, all) => all.indexOf(name) === i);
  const groups = names
    .map((name) => ({
      name,
      color: swatch(known.find((category) => category.name === name)?.color),
      // the site's default, or (when the site did not say) the one named so
      isDefault: categories.data
        ? known.some((category) => category.name === name && category.default)
        : name === "default",
      tags: tags.filter((tag) => (tag.category ?? "") === name && tag.names?.[0]),
    }))
    .filter((group) => group.tags.length > 0)
    .filter((group) => !(hideCreators && group.name === CREATOR_CATEGORY));
  if (!groups.length) {
    return <p className="text-muted-foreground text-xs">No tags.</p>;
  }
  return (
    <div className="flex flex-col gap-2">
      {groups.map((group) => (
        <section
          key={group.name}
          aria-label={group.isDefault ? "Tags" : `Tags: ${group.name || "no category"}`}
        >
          {group.isDefault ? null : (
            <h3 className="mb-1 flex items-center gap-1.5 font-normal text-[11px] text-muted-foreground">
              {group.color ? (
                <span
                  aria-hidden
                  data-color={group.color}
                  className="size-2 shrink-0 rounded-full"
                  style={{ backgroundColor: group.color }}
                />
              ) : null}
              {group.name || "no category"}
            </h3>
          )}
          <ul className="flex flex-wrap gap-1">
            {group.tags.map((tag) => {
              const name = tag.names?.[0] ?? "";
              return (
                <li key={name} className="max-w-full">
                  <Link
                    to={to}
                    search={{ q: escapeValue(name) }}
                    className="inline-flex min-h-10 max-w-full items-center gap-1 rounded-[5px] bg-secondary px-2 py-1 text-secondary-foreground hover:bg-accent hover:text-accent-foreground md:min-h-0 md:px-[7px] md:py-[1px]"
                  >
                    <span className="min-w-0 wrap-anywhere">{name}</span>{" "}
                    <span className="shrink-0 text-[11px] text-muted-foreground">
                      {tag.usages}
                    </span>
                  </Link>
                </li>
              );
            })}
          </ul>
        </section>
      ))}
    </div>
  );
}

/** Where the post comes from: a link only for a web address. */
function Source({ source }: { source: string }) {
  const lines = source.split(/\r?\n/).filter((line) => line.trim());
  return (
    <ul className="flex flex-col gap-0.5">
      {lines.map((line, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: the lines in order
        <li key={i} className="break-all">
          {isWebUrl(line.trim()) ? (
            <a
              href={line.trim()}
              target="_blank"
              rel="noopener noreferrer nofollow ugc"
              className="text-link underline-offset-4 hover:underline"
            >
              {line.trim()}
            </a>
          ) : (
            line
          )}
        </li>
      ))}
    </ul>
  );
}

function DenseFact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-2">
      <dt className="shrink-0 text-muted-foreground">{label}</dt>
      <dd className="min-w-0 wrap-anywhere text-right text-foreground">{children}</dd>
    </div>
  );
}

interface LorebookFactsData {
  spec?: string | null;
  entries: number;
  characters: number;
  scanDepth?: number | null;
  tokenBudget?: number | null;
}

/** Dense label-left, value-right facts for media, card and lorebook posts. */
function PostFacts({
  post,
  card,
  nameHidden = false,
  lorebook,
  sourceNote,
}: {
  post: Post;
  card?: Card;
  /** the card's name is hidden, and its nickname with it */
  nameHidden?: boolean;
  lorebook?: LorebookFactsData | null;
  sourceNote?: string | null;
}) {
  const created = formatDate(post.creationTime);
  const edited = formatDate(post.lastEditTime);
  const sizeParts =
    card || lorebook || post.kind === "lorebook"
      ? []
      : [
          post.canvasWidth && post.canvasHeight
            ? `${post.canvasWidth} × ${post.canvasHeight}`
            : null,
          post.fileSize != null ? formatSize(post.fileSize) : null,
        ].filter(Boolean);
  const entries = card?.lorebook?.entries?.length ?? 0;
  const greetings = card
    ? (card.firstMessage?.trim() ? 1 : 0) +
      (card.alternateGreetings ?? []).filter((one) => one.trim()).length
    : 0;
  const cardFile = card?.format
    ? [
        card.format.toUpperCase(),
        post.fileSize != null ? formatSize(post.fileSize) : null,
      ]
        .filter(Boolean)
        .join(", ")
    : "none";

  return (
    <section aria-label="Facts" className="py-2.5">
      <dl className="flex flex-col gap-1">
        {lorebook ? (
          <>
            {lorebook.spec ? (
              <DenseFact label="Format">{lorebook.spec.toUpperCase()}</DenseFact>
            ) : null}
            <DenseFact label="Entries">{formatNumber(lorebook.entries)}</DenseFact>
            <DenseFact label="Characters">
              {formatNumber(lorebook.characters)}
            </DenseFact>
            {lorebook.scanDepth != null ? (
              <DenseFact label="Scan depth">
                {formatNumber(lorebook.scanDepth)}
              </DenseFact>
            ) : null}
            {lorebook.tokenBudget != null ? (
              <DenseFact label="Token budget">
                {formatNumber(lorebook.tokenBudget)}
              </DenseFact>
            ) : null}
          </>
        ) : card ? (
          <>
            {card.nickname?.trim() && !nameHidden ? (
              <DenseFact label="Nickname">{card.nickname}</DenseFact>
            ) : null}
            <DenseFact label="Spec">{card.spec?.toUpperCase()}</DenseFact>
            <DenseFact label="File">{cardFile}</DenseFact>
            <DenseFact label="Greetings">{greetings}</DenseFact>
            <DenseFact label="Lorebook">
              {entries ? `${entries} entries` : "none"}
            </DenseFact>
          </>
        ) : sizeParts.length ? (
          <DenseFact label="Size">{sizeParts.join(", ")}</DenseFact>
        ) : null}
        <DenseFact label="Safety">{post.safety ?? "unknown"}</DenseFact>
        <DenseFact label="Listed">{post.listed === false ? "No" : "Yes"}</DenseFact>
        <DenseFact label="Uploaded by">{post.user?.name ?? "Anonymous"}</DenseFact>
        {created ? <DenseFact label="Uploaded">{created}</DenseFact> : null}
        {edited ? <DenseFact label="Last edited">{edited}</DenseFact> : null}
        {post.source?.trim() ? (
          <DenseFact label="Source">
            <Source source={post.source} />
          </DenseFact>
        ) : null}
      </dl>
      {sourceNote ? (
        <p className="mt-1.5 wrap-anywhere text-muted-foreground">
          Source: {sourceNote}
        </p>
      ) : null}
    </section>
  );
}

// a key typed into a field, video, tab list or open dialog belongs there
function ignoreArrows(target: EventTarget | null): boolean {
  if (
    document.querySelector("[role=dialog], [role=alertdialog], dialog[open]") !== null
  ) {
    return true;
  }
  const active = document.activeElement;
  if (active instanceof HTMLElement && active.tagName === "VIDEO") {
    return true;
  }
  if (!(target instanceof HTMLElement)) {
    return false;
  }
  return (
    target.isContentEditable ||
    ["INPUT", "TEXTAREA", "SELECT", "VIDEO"].includes(target.tagName) ||
    target.closest(
      "video, [role=tablist], [role=radiogroup], [role=listbox], [role=menu], [role=dialog], [role=alertdialog], dialog[open]",
    ) !== null
  );
}

/** Links to the post before and after in the search (or card), and the arrow keys. */
function PrevNext({
  id,
  section,
  search,
  from,
  aroundSearch,
  fields,
  cardContext,
  hasCards = false,
  keysDisabled = false,
  currentLoaded = false,
}: {
  id: number;
  section: Section;
  search: PostSearch;
  from: LibrarySearch;
  aroundSearch: string;
  fields: string;
  cardContext?: CardContext;
  hasCards?: boolean;
  keysDisabled?: boolean;
  currentLoaded?: boolean;
}) {
  const navigate = useNavigate();
  const inCard = Boolean(cardContext?.active && cardContext.cardId !== null);
  const libraryNeighbours = useNeighbours(id, search, aroundSearch, !inCard);
  const { prev, next } = inCard
    ? { prev: cardContext?.prev ?? null, next: cardContext?.next ?? null }
    : libraryNeighbours;
  const cardId = cardContext?.cardId ?? null;
  usePrefetchNeighbourPosts(prev, next, fields, hasCards);
  usePreloadNeighbours(currentLoaded, prev, next, siteUrl);

  const searchFor = (targetPos: number | undefined): PostSearch =>
    inCard && cardId !== null
      ? forCardPicture(cardId, search)
      : neighbourSearch(from, targetPos);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (
        keysDisabled ||
        event.defaultPrevented ||
        event.altKey ||
        event.ctrlKey ||
        event.metaKey ||
        event.shiftKey ||
        ignoreArrows(event.target)
      ) {
        return;
      }
      const target =
        event.key === "ArrowLeft"
          ? prev
          : event.key === "ArrowRight"
            ? next
            : undefined;
      if (target?.post.id !== undefined) {
        event.preventDefault();
        if (!inCard && target.pos !== undefined) {
          writeReturnAt(section.to, from.q ?? "", target.pos);
        }
        navigate({
          to: "/posts/$id",
          params: { id: String(target.post.id) },
          search:
            inCard && cardId !== null
              ? forCardPicture(cardId, search)
              : neighbourSearch(from, target.pos),
          replace: true,
        });
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [prev, next, navigate, from, section.to, keysDisabled, inCard, cardId, search]);

  const remember = (event: MouseEvent<HTMLAnchorElement>, pos: number | undefined) => {
    if (
      !inCard &&
      pos !== undefined &&
      !event.defaultPrevented &&
      event.button === 0 &&
      !event.metaKey &&
      !event.ctrlKey &&
      !event.shiftKey &&
      !event.altKey
    ) {
      writeReturnAt(section.to, from.q ?? "", pos);
    }
  };

  const pill =
    "inline-flex min-h-10 shrink-0 items-center gap-1 whitespace-nowrap rounded-md border border-control-border px-2.5 text-foreground hover:bg-accent md:min-h-0 md:h-[26px]";
  return (
    <span className="ml-auto flex shrink-0 gap-1.5 md:gap-2">
      {prev?.post.id !== undefined ? (
        <Link
          to="/posts/$id"
          params={{ id: String(prev.post.id) }}
          search={searchFor(prev.pos)}
          replace
          onClick={(event) => remember(event, prev.pos)}
          className={pill}
        >
          <ArrowLeft className="size-3.5" aria-hidden />
          Previous
        </Link>
      ) : null}
      {next?.post.id !== undefined ? (
        <Link
          to="/posts/$id"
          params={{ id: String(next.post.id) }}
          search={searchFor(next.pos)}
          replace
          onClick={(event) => remember(event, next.pos)}
          className={pill}
        >
          Next
          <ArrowRight className="size-3.5" aria-hidden />
        </Link>
      ) : null}
    </span>
  );
}

function DownloadButton({
  post,
  card,
  hideName = false,
  className,
}: {
  post: Post;
  card: Card | null;
  hideName?: boolean;
  className?: string;
}) {
  const id = post.id ?? 0;
  const save = useMutation({
    mutationFn: () =>
      card
        ? download(
            `${API_BASE_URL}/modules/cards/post/${id}/download`,
            fallbackName(id, post.contentUrl),
          )
        : download(siteUrl(post.contentUrl ?? ""), fallbackName(id, post.contentUrl)),
  });
  const label =
    card?.name && !hideName
      ? `Download ${card.name}.${card.format ?? "png"}`
      : card
        ? "Download the card"
        : "Download original";
  return (
    <div className={cn("flex flex-col gap-2", className)}>
      <Button
        className="h-10 rounded-md font-semibold text-sm md:h-[30px] md:text-[13px]"
        disabled={save.isPending || !post.contentUrl}
        onClick={() => save.mutate()}
      >
        <span className="truncate">{label}</span>
      </Button>
      {save.isError ? <ApiErrorMessage error={save.error} /> : null}
    </div>
  );
}

const secondaryBtn =
  "h-10 min-w-0 rounded-md border-control-border bg-transparent px-2 text-sm md:h-[26px] md:text-xs dark:border-control-border dark:bg-transparent";

/** What the editor saved, told once: a reload doesn't say it again. */
function useSavedNotice(id: number): ReactNode {
  const navigate = useNavigate();
  const saved = useLocation({ select: (one) => one.state.saved });
  const [notice, setNotice] = useState<{ postId: number; text: string } | null>(null);
  useEffect(() => {
    if (saved) {
      setNotice({ postId: id, text: saved });
      navigate({
        to: "/posts/$id",
        params: { id: String(id) },
        search: (now) => now,
        replace: true,
        resetScroll: false,
      });
    }
  }, [saved, id, navigate]);
  return notice?.postId === id ? (
    <p role="status" className="rounded-md border bg-card px-2.5 py-1.5">
      {notice.text}
    </p>
  ) : null;
}

/** The card part of a post page: pictures, text and dense details in CSS-ordered columns. */
function CardParts({
  post,
  fields,
  search,
  onTab,
  from,
  section,
}: {
  post: Post;
  fields: string;
  search: PostSearch;
  onTab(tab: string): void;
  from: LibrarySearch;
  section: Section;
}) {
  const id = post.id ?? 0;
  const param = String(id);
  const navigate = useNavigate();
  const card = useQuery(cardQuery(id));
  const versions = useDocumentVersions(id);
  const [mode, setMode] = useTextMode();
  const { hidden, reveal } = useNsfwHidden(post);
  const namesHidden = useNsfwNamesHidden(post);
  const canShare = useCanShareLinks(post);
  const can = usePrivileges();
  const canEditTags = can?.(EDIT_PRIVILEGES.tags) ?? false;
  const canEdit =
    editableFields(can).length > 0 || (can?.(DOCUMENT_EDIT_PRIVILEGE) ?? false);
  const savedNotice = useSavedNotice(id);
  const [exportOpen, setExportOpen] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);
  const [lightbox, setLightbox] = useState<{
    postId: number;
    state: LightboxState;
    opener: HTMLElement | null;
  } | null>(null);
  const activeLightbox = lightbox?.postId === id ? lightbox : null;
  const [keptNotice, setKeptNotice] = useState<{
    postId: number;
    keptPostId: number;
  } | null>(null);
  const [deletedOriginalPostId, setDeletedOriginalPostId] = useState<number | null>(
    null,
  );
  const [archiveFailedPostId, setArchiveFailedPostId] = useState<number | null>(null);
  const keptPostId = keptNotice?.postId === id ? keptNotice.keptPostId : null;
  const originalDeleted = deletedOriginalPostId === id;
  const archiveFailed = archiveFailedPostId === id;
  const viewingVersion = search.version;
  const comparePair = parseCompare(search.compare);
  const isHistorical = viewingVersion !== undefined || comparePair !== null;

  const relations = useQuery({
    ...typedRelationsQuery(id),
    enabled: !isHistorical && card.data != null,
  });

  const gallery = useMemo(() => {
    if (isHistorical || !relations.data?.results) {
      return [];
    }
    const { groups } = groupImages(relations.data.results, card.data?.avatar?.id);
    return groups.find((group) => group.key === "gallery-of")?.items ?? [];
  }, [isHistorical, relations.data, card.data?.avatar?.id]);

  const versionQuery = useQuery({
    ...cardDocumentVersionQuery(id, viewingVersion ?? 0),
    enabled: !hidden && comparePair === null && viewingVersion !== undefined,
  });

  const onViewVersion = (number: number) =>
    navigate({
      to: "/posts/$id",
      params: { id: param },
      search: { ...search, version: number, compare: undefined, tab: undefined },
      resetScroll: false,
    });

  const onBackToCurrent = () =>
    navigate({
      to: "/posts/$id",
      params: { id: param },
      search: { ...search, version: undefined, compare: undefined },
      resetScroll: false,
    });

  const onRestored = () =>
    navigate({
      to: "/posts/$id",
      params: { id: param },
      search: { ...search, version: undefined, compare: undefined, tab: undefined },
      resetScroll: false,
    });

  const onCompare = (a: number, b: number) =>
    navigate({
      to: "/posts/$id",
      params: { id: param },
      search: { ...search, version: undefined, compare: formatCompare(a, b) },
      resetScroll: false,
    });

  if (card.isError) {
    return <ApiErrorMessage error={card.error} />;
  }
  if (!card.data) {
    return <p className="text-muted-foreground">Loading the card…</p>;
  }

  const hasFile = Boolean(post.contentUrl);
  const hasMainPicture = hasCardMainMedia(post, card.data.avatar);
  const hasPictures = hasMainPicture || gallery.length > 0;

  const versionsPanel = (
    <VersionList
      state={versions}
      viewing={viewingVersion}
      onView={onViewVersion}
      onCompare={onCompare}
      onCompareWithCurrent={
        versions.currentNumber !== undefined
          ? (number) => onCompare(number, versions.currentNumber as number)
          : undefined
      }
      renderRestore={(version) => (
        <RestoreControl
          postId={id}
          kind="card"
          number={version.number ?? 0}
          currentNumber={versions.currentNumber}
          onRestored={onRestored}
          onReloadVersions={() => {
            void versions.refetch();
          }}
        />
      )}
    />
  );

  let mainContent: ReactNode;
  if (hidden) {
    mainContent = (
      <div className="flex flex-col gap-4">
        <HiddenText onReveal={reveal} />
        {versions.total > 0 ? (
          <section
            aria-label="Versions"
            className="flex flex-col gap-3 rounded-md border bg-card p-4"
          >
            <h2 className="font-semibold text-base md:text-sm">
              Versions ({versions.total})
            </h2>
            {versionsPanel}
          </section>
        ) : null}
      </div>
    );
  } else if (comparePair !== null) {
    mainContent = (
      <CardCompare
        key={`${id}-cmp-${comparePair[0]}-${comparePair[1]}`}
        postId={id}
        a={comparePair[0]}
        b={comparePair[1]}
        onBack={onBackToCurrent}
      />
    );
  } else if (viewingVersion !== undefined) {
    if (versionQuery.isError) {
      mainContent = (
        <div className="flex flex-col items-start gap-3 rounded-md border bg-card p-4">
          <ApiErrorMessage error={versionQuery.error} />
          <Button type="button" variant="outline" size="sm" onClick={onBackToCurrent}>
            Back to current
          </Button>
        </div>
      );
    } else if (!versionQuery.data) {
      mainContent = (
        <p className="text-muted-foreground">Loading version {viewingVersion}…</p>
      );
    } else {
      mainContent = (
        <>
          <VersionBar
            version={versionQuery.data.version ?? {}}
            currentNumber={versions.currentNumber}
            avatar={versionQuery.data.card?.avatar}
            currentAvatarId={card.data.avatar?.id}
            onBack={onBackToCurrent}
            onCompareWithCurrent={
              versions.currentNumber !== undefined
                ? () => onCompare(viewingVersion, versions.currentNumber as number)
                : undefined
            }
            restore={
              <RestoreControl
                postId={id}
                kind="card"
                number={viewingVersion}
                currentNumber={versions.currentNumber}
                onRestored={onRestored}
                onReloadVersions={() => {
                  void versions.refetch();
                }}
              />
            }
          />
          <CardViewer
            key={`${id}-v${viewingVersion}`}
            card={versionQuery.data.card ?? card.data}
            mode={mode}
            isVersion
            versionCount={versions.total}
            versionsPanel={versionsPanel}
            tab={search.tab}
            onTab={onTab}
          />
        </>
      );
    }
  } else {
    mainContent = (
      <CardViewer
        // another card is another viewer: its pictures start not loaded
        key={id}
        card={card.data}
        mode={mode}
        cardSearch={search}
        relations={relations.data?.results}
        versionCount={versions.total}
        versionsPanel={versionsPanel}
        currentVersionNumber={versions.currentNumber}
        onReloadVersions={() => {
          void versions.refetch();
        }}
        tab={search.tab}
        onTab={onTab}
      />
    );
  }

  return (
    <div
      className={
        hasPictures
          ? "card-grid-three grid grid-cols-1 gap-3"
          : "grid grid-cols-1 gap-3 lg:grid-cols-[240px_minmax(0,1fr)]"
      }
    >
      <CardPictures
        post={post}
        avatar={card.data.avatar}
        title={namesHidden ? NSFW_CARD_NAME : card.data.name || `Post ${id}`}
        gallery={gallery}
        onOpenMain={(opener) =>
          setLightbox({ postId: id, state: { kind: "main" }, opener })
        }
        onOpenGallery={(index, opener) =>
          setLightbox({ postId: id, state: { kind: "gallery", index }, opener })
        }
      />
      <CardLightbox
        state={activeLightbox?.state ?? null}
        post={post}
        avatar={card.data.avatar}
        title={namesHidden ? NSFW_CARD_NAME : card.data.name || `Post ${id}`}
        gallery={gallery}
        pictureSearch={forCardPicture(id, search)}
        opener={activeLightbox?.opener ?? null}
        onChange={(next) =>
          setLightbox((current) =>
            current && current.postId === id ? { ...current, state: next } : current,
          )
        }
        onClose={() => setLightbox(null)}
      />

      <section
        aria-label="Card"
        className={cn(
          "flex min-w-0 flex-col gap-2",
          hasPictures ? "card-col-text" : "lg:col-start-2 lg:row-start-1 lg:self-start",
        )}
      >
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <h1 className="min-w-0 wrap-anywhere font-semibold text-2xl leading-tight md:text-[22px]">
            {namesHidden ? NSFW_CARD_NAME : card.data.name || "Unnamed card"}
          </h1>
          <p className="min-w-0 wrap-anywhere text-muted-foreground">
            {namesHidden ? (
              "Creator hidden"
            ) : card.data.creator ? (
              <>
                by{" "}
                <Link
                  to="/cards"
                  search={{ q: writeFilter("", "creator", card.data.creator) }}
                  className="text-link underline-offset-4 hover:underline"
                >
                  {card.data.creator}
                </Link>
              </>
            ) : (
              "Creator unknown"
            )}
            {card.data.characterVersion
              ? ` · version ${card.data.characterVersion}`
              : null}
          </p>
          {!hidden && comparePair === null ? (
            <div className="ml-auto self-center">
              <TextModeSwitch mode={mode} onChange={setMode} />
            </div>
          ) : null}
        </div>
        {savedNotice}
        {mainContent}
      </section>

      <aside
        aria-label="Details"
        className={cn(
          "flex w-full min-w-0 flex-col rounded-md bg-card px-2.5",
          hasPictures
            ? "card-col-details"
            : "lg:col-start-1 lg:row-start-1 lg:self-start",
        )}
      >
        <PostFacts
          post={post}
          card={card.data}
          nameHidden={namesHidden}
          sourceNote={versions.sourceNote}
        />
        <div className="flex flex-col gap-1.5 border-border border-t py-2.5">
          {hasFile ? (
            <DownloadButton post={post} card={card.data} hideName={namesHidden} />
          ) : (
            <Button
              type="button"
              className="h-10 rounded-md font-semibold text-sm md:h-[30px] md:text-[13px]"
              onClick={() => setExportOpen(true)}
            >
              Export…
            </Button>
          )}
          <CardExportDialog
            post={post}
            card={card.data}
            open={exportOpen}
            onOpenChange={setExportOpen}
          />
          <PostActions
            post={post}
            name={namesHidden ? null : card.data.name || null}
            postFields={fields}
            from={from}
            backTo={section.to}
            layout="grid"
            onShare={canShare ? () => setShareOpen(true) : undefined}
            beforeEdit={
              hasFile ? (
                <Button
                  type="button"
                  variant="outline"
                  className={secondaryBtn}
                  onClick={() => setExportOpen(true)}
                >
                  Export…
                </Button>
              ) : undefined
            }
            edit={
              canEdit ? (
                <Button asChild variant="outline" className={secondaryBtn}>
                  <Link
                    to="/posts/$id/edit"
                    params={{ id: param }}
                    search={placeInList(search)}
                  >
                    Edit
                  </Link>
                </Button>
              ) : undefined
            }
            afterShare={
              <CardFileReplace
                post={post}
                card={card.data}
                postFields={fields}
                onReplaced={(kept) => {
                  setDeletedOriginalPostId(null);
                  setArchiveFailedPostId(null);
                  setKeptNotice(
                    kept !== null ? { postId: id, keptPostId: kept } : null,
                  );
                }}
                onArchiveFailed={() => setArchiveFailedPostId(id)}
              />
            }
            beforeDelete={
              <CardFileDelete
                post={post}
                postFields={fields}
                hideNames={namesHidden}
                onDeleted={() => {
                  setKeptNotice(null);
                  setArchiveFailedPostId(null);
                  setDeletedOriginalPostId(id);
                }}
              />
            }
            deleteLabel="Delete card…"
          />
          {canShare ? (
            <ShareLinksDialog
              post={post}
              open={shareOpen}
              onOpenChange={setShareOpen}
            />
          ) : null}
          {keptPostId !== null ? (
            <p role="status" className="rounded-md border bg-background px-2.5 py-1.5">
              Old picture kept as{" "}
              <Link
                to="/posts/$id"
                params={{ id: String(keptPostId) }}
                className="text-link underline-offset-4 hover:underline"
              >
                post #{keptPostId}
              </Link>
            </p>
          ) : null}
          {originalDeleted ? (
            <p role="status" className="rounded-md border bg-background px-2.5 py-1.5">
              Original deleted
            </p>
          ) : null}
          {archiveFailed ? (
            <p
              role="alert"
              className="rounded-md border bg-background px-2.5 py-1.5 text-warn text-xs"
            >
              Linked pictures weren&rsquo;t downloaded; you can download them from the
              Image links tab.
            </p>
          ) : null}
        </div>
        <div className="flex flex-col gap-2 border-border border-t py-2.5">
          <div className="flex items-center justify-between gap-2">
            <h2 className="font-semibold text-[13px] text-foreground">Tags</h2>
            {canEditTags ? (
              <Link
                to="/posts/$id/edit"
                params={{ id: param }}
                search={{ ...placeInList(search), tab: "details" }}
                state={{ focusTags: true }}
                aria-label="Edit tags"
                className="inline-flex min-h-10 items-center text-link underline-offset-4 hover:underline md:min-h-0"
              >
                Edit
              </Link>
            ) : null}
          </div>
          <TagGroups
            tags={post.tags ?? []}
            to={section.to}
            hideCreators={namesHidden}
          />
        </div>
      </aside>
    </div>
  );
}

function LorebookLayout({
  post,
  fields,
  search,
  from,
  section,
  namesHidden,
}: {
  post: Post;
  fields: string;
  search: PostSearch;
  from: LibrarySearch;
  section: Section;
  namesHidden: boolean;
}) {
  const id = post.id ?? 0;
  const param = String(id);
  const detailsId = useId();
  const navigate = useNavigate();
  const can = usePrivileges();
  const canEdit =
    editableFields(can).length > 0 || (can?.(DOCUMENT_EDIT_PRIVILEGE) ?? false);
  const hasActions = canEdit || (can?.(DELETE_PRIVILEGE) ?? false);
  const savedNotice = useSavedNotice(id);
  const versions = useDocumentVersions(id);
  const { hidden, reveal } = useNsfwHidden(post);
  const viewingVersion = search.version;
  const comparePair = parseCompare(search.compare);

  const answer = useQuery(lorebookQuery(id));
  const versionAnswer = useQuery({
    ...lorebookDocumentVersionQuery(id, viewingVersion ?? 0),
    enabled: !hidden && comparePair === null && viewingVersion !== undefined,
  });

  const activeBook =
    viewingVersion !== undefined ? versionAnswer.data?.lorebook : answer.data;
  const lorebookFacts = useMemo<LorebookFactsData | null>(() => {
    if (hidden || !activeBook) {
      return null;
    }
    const book = activeBook.lorebook;
    const totals = countsOf(book?.entries ?? []);
    return {
      spec: activeBook.spec,
      entries: totals.entries,
      characters: totals.characters,
      scanDepth: book?.scanDepth,
      tokenBudget: book?.tokenBudget,
    };
  }, [hidden, activeBook]);

  const onViewVersion = (number: number) =>
    navigate({
      to: "/posts/$id",
      params: { id: param },
      search: { ...search, version: number, compare: undefined },
      resetScroll: false,
    });

  const onBackToCurrent = () =>
    navigate({
      to: "/posts/$id",
      params: { id: param },
      search: { ...search, version: undefined, compare: undefined },
      resetScroll: false,
    });

  const onCompare = (a: number, b: number) =>
    navigate({
      to: "/posts/$id",
      params: { id: param },
      search: { ...search, version: undefined, compare: formatCompare(a, b) },
      resetScroll: false,
    });

  return (
    <div className="flex flex-col-reverse gap-3 lg:flex-row lg:items-start">
      <aside
        id={detailsId}
        aria-label="Details"
        className="flex w-full min-w-0 flex-col rounded-md bg-card px-2.5 lg:w-[240px] lg:shrink-0"
      >
        <PostFacts
          post={post}
          lorebook={lorebookFacts}
          sourceNote={versions.sourceNote}
        />
        {hasActions ? (
          <div className="flex flex-col gap-1.5 border-border border-t py-2.5">
            <PostActions
              post={post}
              name={namesHidden ? null : post.lorebook?.name || null}
              postFields={fields}
              from={from}
              backTo={section.to}
              edit={
                canEdit ? (
                  <Button
                    asChild
                    variant="outline"
                    className={cn(secondaryBtn, "flex-1")}
                  >
                    <Link
                      to="/posts/$id/edit"
                      params={{ id: param }}
                      search={placeInBook(search)}
                    >
                      Edit
                    </Link>
                  </Button>
                ) : null
              }
            />
          </div>
        ) : null}
        {answer.data ? (
          <LinkedCards postId={id} cardIds={answer.data.cardIds ?? []} />
        ) : null}
        <div className="flex flex-col gap-2 border-border border-t py-2.5">
          <h2 className="font-semibold text-[13px] text-foreground">Tags</h2>
          <TagGroups
            tags={post.tags ?? []}
            to={section.to}
            hideCreators={namesHidden}
          />
        </div>
        {versions.total > 0 ? (
          <section
            aria-label="Versions"
            className="flex flex-col gap-2 border-border border-t py-2.5"
          >
            <h2 className="font-semibold text-[13px] text-foreground">
              Versions ({versions.total})
            </h2>
            <VersionList
              state={versions}
              viewing={search.version}
              compact
              onView={onViewVersion}
              onCompare={onCompare}
              onCompareWithCurrent={
                versions.currentNumber !== undefined
                  ? (number) => onCompare(number, versions.currentNumber as number)
                  : undefined
              }
              renderRestore={(version) => (
                <RestoreControl
                  postId={id}
                  kind="lorebook"
                  number={version.number ?? 0}
                  currentNumber={versions.currentNumber}
                  onRestored={onBackToCurrent}
                  onReloadVersions={() => {
                    void versions.refetch();
                  }}
                />
              )}
            />
          </section>
        ) : null}
      </aside>
      <section aria-label="Lorebook" className="flex min-w-0 flex-1 flex-col gap-2">
        {savedNotice}
        {comparePair !== null ? (
          hidden ? (
            <HiddenText onReveal={reveal} />
          ) : (
            <LorebookCompare
              key={`${id}-cmp-${comparePair[0]}-${comparePair[1]}`}
              postId={id}
              a={comparePair[0]}
              b={comparePair[1]}
              onBack={onBackToCurrent}
            />
          )
        ) : (
          <LorebookParts
            key={`${id}-v${search.version ?? "current"}`}
            post={post}
            search={search}
            detailsId={detailsId}
            answer={answer}
            versionAnswer={versionAnswer}
            versions={versions}
            renderRestore={(number) => (
              <RestoreControl
                postId={id}
                kind="lorebook"
                number={number}
                currentNumber={versions.currentNumber}
                onRestored={onBackToCurrent}
                onReloadVersions={() => {
                  void versions.refetch();
                }}
              />
            )}
          />
        )}
      </section>
    </div>
  );
}

function MediaLayout({
  post,
  title,
  fields,
  from,
  section,
  afterDelete,
  hasCards,
  onFullSizeChange,
  onLoaded,
}: {
  post: Post;
  title: string;
  fields: string;
  from: LibrarySearch;
  section: Section;
  afterDelete?: { cardId: number; search: PostSearch };
  hasCards: boolean;
  onFullSizeChange(full: boolean): void;
  onLoaded(): void;
}) {
  const canShare = useCanShareLinks(post);
  const [shareOpen, setShareOpen] = useState(false);

  return (
    <div className="flex flex-col-reverse gap-3 lg:flex-row lg:items-start">
      <aside
        aria-label="Details"
        className="flex w-full min-w-0 flex-col rounded-md bg-card px-2.5 lg:w-[240px] lg:shrink-0"
      >
        <PostFacts post={post} />
        <div className="flex flex-col gap-1.5 border-border border-t py-2.5">
          <DownloadButton post={post} card={null} />
          <PostActions
            post={post}
            name={null}
            postFields={fields}
            from={from}
            backTo={section.to}
            afterDelete={afterDelete}
            onShare={canShare ? () => setShareOpen(true) : undefined}
          />
          {canShare ? (
            <ShareLinksDialog
              post={post}
              open={shareOpen}
              onOpenChange={setShareOpen}
            />
          ) : null}
        </div>
        <UsedIn postId={post.id ?? 0} hasCards={hasCards} />
        <div className="flex flex-col gap-2 border-border border-t py-2.5">
          <h2 className="font-semibold text-[13px] text-foreground">Tags</h2>
          <TagGroups tags={post.tags ?? []} to={section.to} hideCreators={false} />
        </div>
      </aside>
      <MediaPicture
        key={post.id}
        post={post}
        title={title}
        onFullSizeChange={onFullSizeChange}
        onLoaded={onLoaded}
      />
    </div>
  );
}

function Breadcrumb({
  title,
  id,
  section,
  search,
  aroundSearch,
  fields,
  from,
  cardContext,
  hasCards = false,
  heading = false,
  hideNameBelowMd = false,
  keysDisabled = false,
  currentLoaded = false,
}: {
  title: string;
  id: number | null;
  section: Section | null;
  search?: PostSearch;
  aroundSearch?: string;
  fields?: string;
  from: LibrarySearch;
  cardContext?: CardContext;
  hasCards?: boolean;
  /** render the post title as the page's h1 (media post layout) */
  heading?: boolean;
  /** hide `/` and the name below md when the page shows the name as its own h1 */
  hideNameBelowMd?: boolean;
  keysDisabled?: boolean;
  currentLoaded?: boolean;
}) {
  const inCard = Boolean(
    cardContext?.active && cardContext.cardId !== null && search !== undefined,
  );
  return (
    <nav
      aria-label="Breadcrumb"
      className="flex flex-nowrap items-center gap-x-1.5 text-muted-foreground"
    >
      {inCard && cardContext && cardContext.cardId !== null && search !== undefined ? (
        <Link
          to="/posts/$id"
          params={{ id: String(cardContext.cardId) }}
          search={backToCard(search)}
          className="inline-flex min-h-10 min-w-0 max-w-full items-center gap-1 whitespace-nowrap text-link underline-offset-4 hover:underline md:min-h-0 md:py-0.5"
        >
          {cardContext.name ? (
            <>
              <span className="shrink-0">Back to</span>{" "}
              <span className="min-w-0 truncate">{cardContext.name}</span>{" "}
              <span className="shrink-0">card</span>
            </>
          ) : (
            "Back to card"
          )}
        </Link>
      ) : (
        <Link
          to={section ? section.to : "/posts"}
          search={from}
          className="inline-flex min-h-10 shrink-0 items-center whitespace-nowrap text-link underline-offset-4 hover:underline md:min-h-0 md:py-0.5"
        >
          {section ? `Back to ${section.name}` : "Back"}
        </Link>
      )}
      <span
        aria-hidden
        className={cn("shrink-0", hideNameBelowMd && "hidden md:inline")}
      >
        /
      </span>
      {heading ? (
        <h1
          className={cn(
            "font-normal text-foreground",
            inCard ? "shrink-0 whitespace-nowrap" : "min-w-0 flex-1 truncate",
          )}
        >
          {title}
        </h1>
      ) : (
        <span
          className={cn(
            "min-w-0 flex-1 truncate",
            hideNameBelowMd && "hidden md:inline",
          )}
        >
          {title}
        </span>
      )}
      {id !== null &&
      section !== null &&
      search !== undefined &&
      aroundSearch !== undefined &&
      fields !== undefined ? (
        <PrevNext
          id={id}
          section={section}
          search={search}
          from={from}
          aroundSearch={aroundSearch}
          fields={fields}
          cardContext={cardContext}
          hasCards={hasCards}
          keysDisabled={keysDisabled}
          currentLoaded={currentLoaded}
        />
      ) : null}
    </nav>
  );
}

/** `/posts/$id`: a post, and its card on a site with cards. */
export function PostPage() {
  const { id: param } = useParams({ from: "/posts/$id" });
  const search = useSearch({ from: "/posts/$id" });
  const navigate = useNavigate();
  const from = fromLibrary(search);
  const id = Number(param);
  const valid = Number.isSafeInteger(id) && id > 0;
  const [fullSizePostId, setFullSizePostId] = useState<number | null>(null);
  const [loadedPostId, setLoadedPostId] = useState<number | null>(null);
  const fullSize = fullSizePostId === id;
  const onFullSizeChange = (full: boolean) => setFullSizePostId(full ? id : null);
  const onLoaded = () => setLoadedPostId(id);

  const info = useQuery(infoQuery);
  const modules = useModules();
  const hasCards = modules.includes("cards");
  const known = info.isSuccess || info.isError;
  const fields = postFields(hasCards);
  const post = useQuery({
    ...postQuery(id, fields),
    enabled: valid && known,
  });
  const { hidden: nsfwHidden } = useNsfwHidden(post.data);
  const namesHidden = useNsfwNamesHidden(post.data);
  const isLorebook = hasCards && post.data?.kind === "lorebook";
  const hasCard = Boolean(hasCards && post.data?.card != null);
  const isMedia = Boolean(post.data && !isLorebook && !hasCard);
  const cardContext = useCardContext(
    id,
    search.card,
    fields,
    valid && hasCards && isMedia && search.card !== undefined,
  );
  const title = post.data
    ? isLorebook
      ? namesHidden
        ? NSFW_LOREBOOK_NAME
        : post.data.lorebook?.name || "Unnamed lorebook"
      : namesHidden
        ? NSFW_CARD_NAME
        : post.data.card?.name || `Post ${id}`
    : `Post ${param}`;
  useDocumentTitle(title);

  // the tab is in the URL, without a history entry of its own
  const onTab = (tab: string) =>
    navigate({
      to: "/posts/$id",
      params: { id: param },
      search: { ...search, tab },
      replace: true,
      resetScroll: false,
    });

  if (!valid || post.isError) {
    return (
      <main className="mx-auto flex max-w-5xl flex-col items-start gap-4 px-4 py-6 sm:px-8">
        <Breadcrumb title={`Post ${param}`} id={null} section={null} from={from} />
        <h1 className="font-semibold text-2xl">Post {param}</h1>
        <ApiErrorMessage
          error={
            post.error ??
            new Error(`There is no post ${param}: a post's number is a whole number.`)
          }
        />
      </main>
    );
  }
  if (!post.data) {
    return (
      <main className="mx-auto max-w-[1360px] px-4 py-6 sm:px-8">
        <p className="text-muted-foreground">Loading post {id}…</p>
      </main>
    );
  }
  const data = post.data;
  const section = sectionOfPost(data, modules);
  const aroundSearch = scopedQuery(from.q ?? "", section, hasCards);
  const comparing = parseCompare(search.compare) !== null;
  const pageShowsNameHeading = hasCard || (isLorebook && !nsfwHidden && !comparing);
  const afterDelete =
    cardContext.active && cardContext.cardId !== null
      ? { cardId: cardContext.cardId, search: backToCard(search) }
      : undefined;
  return (
    <main className="flex flex-col gap-2 px-4 pt-2 pb-4 text-sm md:text-xs">
      <Breadcrumb
        title={title}
        id={id}
        section={section}
        search={search}
        aroundSearch={aroundSearch}
        fields={fields}
        from={from}
        cardContext={cardContext}
        hasCards={hasCards}
        heading={isMedia}
        hideNameBelowMd={pageShowsNameHeading}
        keysDisabled={fullSize}
        currentLoaded={loadedPostId === id}
      />
      {isLorebook ? (
        <CardsOnly>
          <LorebookLayout
            post={data}
            fields={fields}
            search={search}
            from={from}
            section={section}
            namesHidden={namesHidden}
          />
        </CardsOnly>
      ) : hasCard ? (
        <CardsOnly>
          <CardParts
            post={data}
            fields={fields}
            search={search}
            onTab={onTab}
            from={from}
            section={section}
          />
        </CardsOnly>
      ) : (
        <MediaLayout
          post={data}
          title={title}
          fields={fields}
          from={from}
          section={section}
          afterDelete={afterDelete}
          hasCards={hasCards}
          onFullSizeChange={onFullSizeChange}
          onLoaded={onLoaded}
        />
      )}
    </main>
  );
}

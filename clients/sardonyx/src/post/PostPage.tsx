import { useMutation, useQuery } from "@tanstack/react-query";
import { Link, useNavigate, useParams, useSearch } from "@tanstack/react-router";
import { ArrowLeft, ArrowRight, Download } from "lucide-react";
import { type MouseEvent, type ReactNode, useEffect, useState } from "react";
import { API_BASE_URL } from "@/api/client";
import { infoQuery, useModules } from "@/app/info";
import {
  BLURRED,
  HiddenText,
  NSFW_CARD_NAME,
  NSFW_LOREBOOK_NAME,
  NsfwCover,
  useNsfwHidden,
  useNsfwNamesHidden,
} from "@/app/nsfw";
import {
  type Section,
  type SectionPath,
  scopedQuery,
  sectionOfPost,
} from "@/app/sections";
import { useDocumentTitle } from "@/app/title";
import { CardViewer } from "@/card/CardViewer";
import { LorebookParts } from "@/card/LorebookPage";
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
import { RestoreControl } from "@/versions/RestoreControl";
import { useDocumentVersions } from "@/versions/useDocumentVersions";
import { VersionBar } from "@/versions/VersionBar";
import { VersionList } from "@/versions/VersionList";
import { CardExportDialog } from "./CardExportDialog";
import { CardFileDelete } from "./CardFileDelete";
import { CardFileReplace } from "./CardFileReplaceDialog";
import { download, fallbackName } from "./download";
import { MediaPicture } from "./MediaPicture";
import {
  neighbourSearch,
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
  type Post,
  postFields,
  postQuery,
} from "./queries";
import { ShareLinksDialog, useCanShareLinks } from "./ShareLinks";
import { formatCompare, fromLibrary, type PostSearch, parseCompare } from "./search";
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

/** A NSFW post kept out of sight: its thumbnail, blurred, under the cover. */
function HiddenPicture({
  thumbnailUrl,
  onReveal,
}: {
  thumbnailUrl: string | null | undefined;
  onReveal(): void;
}) {
  return (
    <div className="relative aspect-square w-full max-w-md self-center overflow-hidden rounded-xl border bg-muted">
      {thumbnailUrl ? (
        <img
          src={siteUrl(thumbnailUrl)}
          alt=""
          className={cn("size-full object-cover", BLURRED)}
        />
      ) : null}
      <NsfwCover onReveal={onReveal} />
    </div>
  );
}

/**
 * The post's picture (or a card's avatar when it has one) at the largest
 * size that fits, a click away from its full size; a video with the
 * browser's controls; a CHARX card (or any other file) as its thumbnail. A
 * NSFW post, while hidden, as a blurred thumbnail: its file is not loaded
 * until it is revealed.
 */
function Picture({
  post,
  avatar,
  title,
  onFullSizeChange,
}: {
  post: Post;
  avatar?: Card["avatar"];
  title: string;
  onFullSizeChange?(full: boolean): void;
}) {
  const [full, setFull] = useState(false);
  const { hidden, reveal } = useNsfwHidden(post);
  useEffect(() => {
    onFullSizeChange?.(full);
    return () => onFullSizeChange?.(false);
  }, [full, onFullSizeChange]);
  const media = avatar
    ? {
        isVideo: Boolean(avatar.mimeType?.startsWith("video/") && avatar.contentUrl),
        isPicture: Boolean(avatar.mimeType?.startsWith("image/") && avatar.contentUrl),
        contentUrl: avatar.contentUrl,
        thumbnailUrl: avatar.thumbnailUrl,
        width: undefined,
        height: undefined,
      }
    : {
        isVideo: Boolean(post.type === "video" && post.contentUrl),
        isPicture: Boolean(
          (post.type === "image" || post.type === "animation") && post.contentUrl,
        ),
        contentUrl: post.contentUrl,
        thumbnailUrl: post.thumbnailUrl,
        width: post.canvasWidth ?? undefined,
        height: post.canvasHeight ?? undefined,
      };
  if (hidden) {
    return (
      <HiddenPicture
        thumbnailUrl={media.thumbnailUrl ?? post.thumbnailUrl}
        onReveal={reveal}
      />
    );
  }
  if (media.isVideo && media.contentUrl) {
    return (
      // biome-ignore lint/a11y/useMediaCaption: the site has no captions for its videos
      <video
        controls
        preload="metadata"
        src={siteUrl(media.contentUrl)}
        poster={media.thumbnailUrl ? siteUrl(media.thumbnailUrl) : undefined}
        className="max-h-[80vh] w-full rounded-xl bg-muted"
      />
    );
  }
  const source = media.isPicture ? media.contentUrl : media.thumbnailUrl;
  if (!source) {
    return null;
  }
  const picture = (
    <img
      src={siteUrl(source)}
      alt={title}
      width={media.isPicture ? media.width : undefined}
      height={media.isPicture ? media.height : undefined}
      className={cn(
        "rounded-xl",
        full ? "max-w-none" : "h-auto max-h-[80vh] w-auto max-w-full object-contain",
      )}
    />
  );
  if (!media.isPicture) {
    return picture;
  }
  return (
    <div className={cn(full && "overflow-auto")}>
      <button
        type="button"
        aria-label={
          full ? "Fit the picture to the page" : "Show the picture at full size"
        }
        aria-pressed={full}
        onClick={() => setFull((now) => !now)}
        className={cn(
          "block rounded-xl focus-visible:outline-2 focus-visible:outline-ring",
          full ? "cursor-zoom-out" : "cursor-zoom-in",
        )}
      >
        {picture}
      </button>
    </div>
  );
}

/**
 * The post's tags under their categories, in the categories' order: the
 * one list of tags on the page. The default category has no heading.
 */
function TagGroups({
  tags,
  to,
  hideCreators,
  compact = false,
}: {
  tags: NonNullable<Post["tags"]>;
  to: SectionPath;
  /** a NSFW card's creator is hidden: the `creator` category is left out */
  hideCreators: boolean;
  /** dense media-column style */
  compact?: boolean;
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
    return (
      <p className={cn("text-muted-foreground", compact ? "text-xs" : "text-sm")}>
        No tags.
      </p>
    );
  }
  return (
    <div className={cn("flex flex-col", compact ? "gap-2" : "gap-3")}>
      {groups.map((group) => (
        <section
          key={group.name}
          aria-label={group.isDefault ? "Tags" : `Tags: ${group.name || "no category"}`}
        >
          {group.isDefault ? null : compact ? (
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
          ) : (
            <h3 className="mb-1.5 flex items-center gap-2 font-semibold text-muted-foreground text-xs uppercase tracking-wide">
              {group.color ? (
                <span
                  aria-hidden
                  data-color={group.color}
                  className="size-2.5 rounded-full border"
                  style={{ backgroundColor: group.color }}
                />
              ) : null}
              {group.name || "no category"}
            </h3>
          )}
          <ul className={cn("flex flex-wrap", compact ? "gap-1" : "gap-1.5")}>
            {group.tags.map((tag) => {
              const name = tag.names?.[0] ?? "";
              return (
                <li key={name} className="max-w-full">
                  <Link
                    to={to}
                    search={{ q: escapeValue(name) }}
                    className={
                      compact
                        ? "inline-flex min-h-10 max-w-full items-center gap-1 rounded-[5px] bg-secondary px-2 py-1 text-secondary-foreground hover:bg-accent hover:text-accent-foreground md:min-h-0 md:px-[7px] md:py-[1px]"
                        : "inline-flex max-w-full items-center gap-1.5 rounded-2xl bg-secondary px-2.5 py-1 text-secondary-foreground text-sm hover:bg-accent hover:text-accent-foreground"
                    }
                    style={
                      !compact && group.color
                        ? { boxShadow: `inset 3px 0 0 ${group.color}` }
                        : undefined
                    }
                  >
                    <span className="min-w-0 wrap-anywhere">{name}</span>{" "}
                    <span
                      className={cn(
                        "shrink-0 text-muted-foreground",
                        compact ? "text-[11px]" : "text-xs",
                      )}
                    >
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

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex flex-col">
      <dt className="text-muted-foreground text-xs">{label}</dt>
      <dd className="font-medium">{children}</dd>
    </div>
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

/** Dense label-left, value-right facts for media and card posts. */
function PostFacts({
  post,
  card,
  sourceNote,
}: {
  post: Post;
  card?: Card;
  sourceNote?: string | null;
}) {
  const created = formatDate(post.creationTime);
  const edited = formatDate(post.lastEditTime);
  const sizeParts = card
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
        {card ? (
          <>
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

function Facts({ post }: { post: Post }) {
  const created = formatDate(post.creationTime);
  const edited = formatDate(post.lastEditTime);
  return (
    <dl className="grid grid-cols-2 gap-3 rounded-xl border bg-card p-4">
      <Fact label="Safety">{post.safety ?? "unknown"}</Fact>
      <Fact label="Listed">{post.listed === false ? "No" : "Yes"}</Fact>
      {post.fileSize != null ? (
        <Fact label="File size">{formatSize(post.fileSize)}</Fact>
      ) : null}
      {post.canvasWidth && post.canvasHeight ? (
        <Fact label="Dimensions">
          {post.canvasWidth} × {post.canvasHeight}
        </Fact>
      ) : null}
      <Fact label="Uploaded by">{post.user?.name ?? "Anonymous"}</Fact>
      {created ? <Fact label="Uploaded">{created}</Fact> : null}
      {edited ? <Fact label="Last edited">{edited}</Fact> : null}
      {post.source?.trim() ? (
        <div className="col-span-2">
          <Fact label="Source">
            <Source source={post.source} />
          </Fact>
        </div>
      ) : null}
    </dl>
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

/** Links to the post before and after in the search, and the arrow keys. */
function PrevNext({
  id,
  section,
  search,
  from,
  aroundSearch,
  fields,
  dense = false,
  keysDisabled = false,
  currentLoaded = false,
}: {
  id: number;
  section: Section;
  search: PostSearch;
  from: LibrarySearch;
  aroundSearch: string;
  fields: string;
  dense?: boolean;
  keysDisabled?: boolean;
  currentLoaded?: boolean;
}) {
  const navigate = useNavigate();
  const { prev, next } = useNeighbours(id, search, aroundSearch);
  usePrefetchNeighbourPosts(prev, next, fields);
  usePreloadNeighbours(currentLoaded, prev, next, siteUrl);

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
        if (target.pos !== undefined) {
          writeReturnAt(section.to, from.q ?? "", target.pos);
        }
        navigate({
          to: "/posts/$id",
          params: { id: String(target.post.id) },
          search: neighbourSearch(from, target.pos),
          replace: true,
        });
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [prev, next, navigate, from, section.to, keysDisabled]);

  const remember = (event: MouseEvent<HTMLAnchorElement>, pos: number | undefined) => {
    if (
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

  const pill = dense
    ? "inline-flex min-h-10 items-center gap-1 rounded-md border border-control-border px-2.5 text-foreground hover:bg-accent md:min-h-0 md:h-[26px]"
    : "inline-flex items-center gap-1 rounded-full border border-control-border px-3 py-0.5 text-foreground hover:bg-accent";
  return (
    <span className="ml-auto flex gap-2">
      {prev?.post.id !== undefined ? (
        <Link
          to="/posts/$id"
          params={{ id: String(prev.post.id) }}
          search={neighbourSearch(from, prev.pos)}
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
          search={neighbourSearch(from, next.pos)}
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
  compact = false,
  className,
}: {
  post: Post;
  card: Card | null;
  hideName?: boolean;
  compact?: boolean;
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
        : compact
          ? "Download original"
          : "Download the original";
  return (
    <div className={cn("flex flex-col gap-2", className)}>
      <Button
        className={
          compact
            ? "h-10 rounded-md font-semibold text-sm md:h-[30px] md:text-[13px]"
            : "h-11 rounded-xl"
        }
        disabled={save.isPending || !post.contentUrl}
        onClick={() => save.mutate()}
      >
        {compact ? null : <Download />}
        <span className="truncate">{label}</span>
      </Button>
      {save.isError ? <ApiErrorMessage error={save.error} /> : null}
    </div>
  );
}

/** Whether this card has a main picture, video or thumbnail to show. */
function hasCardMainMedia(post: Post, avatar: Card["avatar"]): boolean {
  if (avatar) {
    const isVideo = Boolean(avatar.mimeType?.startsWith("video/") && avatar.contentUrl);
    const isPicture = Boolean(
      avatar.mimeType?.startsWith("image/") && avatar.contentUrl,
    );
    return Boolean(isVideo || isPicture || avatar.thumbnailUrl);
  }
  const isVideo = Boolean(post.type === "video" && post.contentUrl);
  const isPicture = Boolean(
    (post.type === "image" || post.type === "animation") && post.contentUrl,
  );
  return Boolean(isVideo || isPicture || post.thumbnailUrl);
}

/** The card part of a post page: pictures, text and dense details in CSS-ordered columns. */
function CardParts({
  post,
  fields,
  search,
  onTab,
  from,
  section,
  onFullSizeChange,
}: {
  post: Post;
  fields: string;
  search: PostSearch;
  onTab(tab: string): void;
  from: LibrarySearch;
  section: Section;
  onFullSizeChange(full: boolean): void;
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
  const [exportOpen, setExportOpen] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);
  const [keptNotice, setKeptNotice] = useState<{
    postId: number;
    keptPostId: number;
  } | null>(null);
  const [deletedOriginalPostId, setDeletedOriginalPostId] = useState<number | null>(
    null,
  );
  const keptPostId = keptNotice?.postId === id ? keptNotice.keptPostId : null;
  const originalDeleted = deletedOriginalPostId === id;
  const viewingVersion = search.version;
  const comparePair = parseCompare(search.compare);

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
  const hasPictures = hasMainPicture;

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

  const secondaryBtn =
    "h-10 min-w-0 rounded-md border-control-border bg-transparent px-2 text-sm md:h-[26px] md:text-xs dark:border-control-border dark:bg-transparent";

  return (
    <div
      className={
        hasPictures
          ? "card-grid-three grid grid-cols-1 gap-3 lg:grid-cols-[340px_minmax(0,1fr)] lg:grid-rows-[auto_1fr] min-[1400px]:grid-rows-1"
          : "grid grid-cols-1 gap-3 lg:grid-cols-[240px_minmax(0,1fr)]"
      }
    >
      {hasPictures ? (
        <section
          aria-label="Pictures"
          className="flex min-w-0 flex-col gap-2.5 lg:col-start-1 lg:row-start-1 min-[1400px]:col-start-2 min-[1400px]:row-start-1 min-[1400px]:self-start"
        >
          <Picture
            key={post.id}
            post={post}
            avatar={card.data.avatar}
            title={namesHidden ? NSFW_CARD_NAME : card.data.name || `Post ${id}`}
            onFullSizeChange={onFullSizeChange}
          />
        </section>
      ) : null}

      <section
        aria-label="Card"
        className={cn(
          "flex min-w-0 flex-col gap-2 lg:col-start-2 lg:row-start-1 lg:self-start",
          hasPictures &&
            "lg:row-span-2 min-[1400px]:col-start-3 min-[1400px]:row-start-1 min-[1400px]:row-span-1 min-[1400px]:pl-1.5",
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
              <TextModeSwitch mode={mode} onChange={setMode} compact />
            </div>
          ) : null}
        </div>
        {mainContent}
      </section>

      <aside
        aria-label="Details"
        className={cn(
          "flex w-full min-w-0 flex-col rounded-md bg-card px-2.5 lg:col-start-1 lg:self-start min-[1400px]:col-start-1 min-[1400px]:row-start-1",
          hasPictures ? "lg:row-start-2" : "lg:row-start-1",
        )}
      >
        <PostFacts post={post} card={card.data} sourceNote={versions.sourceNote} />
        <div className="flex flex-col gap-1.5 border-border border-t py-2.5">
          {hasFile ? (
            <DownloadButton
              post={post}
              card={card.data}
              hideName={namesHidden}
              compact
            />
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
            compact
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
            afterShare={
              <CardFileReplace
                post={post}
                card={card.data}
                postFields={fields}
                compact
                onReplaced={(kept) => {
                  setDeletedOriginalPostId(null);
                  setKeptNotice(
                    kept !== null ? { postId: id, keptPostId: kept } : null,
                  );
                }}
              />
            }
            beforeDelete={
              <CardFileDelete
                post={post}
                postFields={fields}
                hideNames={namesHidden}
                compact
                onDeleted={() => {
                  setKeptNotice(null);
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
        </div>
        <div className="flex flex-col gap-2 border-border border-t py-2.5">
          <h2 className="font-semibold text-[13px] text-foreground">Tags</h2>
          <TagGroups
            tags={post.tags ?? []}
            to={section.to}
            hideCreators={namesHidden}
            compact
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
  const navigate = useNavigate();
  const versions = useDocumentVersions(id);
  const { hidden, reveal } = useNsfwHidden(post);
  const comparePair = parseCompare(search.compare);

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
    <div className="flex flex-col gap-8 lg:flex-row lg:items-start">
      <aside className="flex min-w-0 flex-col gap-5 lg:w-[340px] lg:shrink-0">
        <PostActions
          post={post}
          name={namesHidden ? null : post.lorebook?.name || null}
          postFields={fields}
          from={from}
          backTo={section.to}
        />
        <PostDetails post={post} sectionTo={section.to} hideCreators={namesHidden} />
        {versions.sourceNote ? (
          <p className="break-words text-muted-foreground text-sm">
            Source: {versions.sourceNote}
          </p>
        ) : null}
        {versions.total > 0 ? (
          <section
            aria-label="Versions"
            className="flex flex-col gap-3 rounded-xl border bg-card p-4"
          >
            <h2 className="font-semibold text-xl">Versions ({versions.total})</h2>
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
      <div className="min-w-0 flex-1">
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
      </div>
    </div>
  );
}

function PostDetails({
  post,
  sectionTo,
  hideCreators,
}: {
  post: Post;
  sectionTo: SectionPath;
  hideCreators: boolean;
}) {
  return (
    <>
      <Facts post={post} />
      <TagGroups tags={post.tags ?? []} to={sectionTo} hideCreators={hideCreators} />
    </>
  );
}

function MediaLayout({
  post,
  title,
  fields,
  from,
  section,
  hasCards,
  onFullSizeChange,
  onLoaded,
}: {
  post: Post;
  title: string;
  fields: string;
  from: LibrarySearch;
  section: Section;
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
          <DownloadButton post={post} card={null} compact />
          <PostActions
            post={post}
            name={null}
            postFields={fields}
            from={from}
            backTo={section.to}
            compact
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
          <TagGroups
            tags={post.tags ?? []}
            to={section.to}
            hideCreators={false}
            compact
          />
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
  dense = false,
  heading = false,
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
  /** dense media/card layout */
  dense?: boolean;
  /** render the post title as the page's h1 (media post layout) */
  heading?: boolean;
  keysDisabled?: boolean;
  currentLoaded?: boolean;
}) {
  return (
    <nav
      aria-label="Breadcrumb"
      className={
        dense
          ? "flex flex-wrap items-center gap-x-1.5 gap-y-1 text-muted-foreground"
          : "mb-5 flex flex-wrap items-center gap-2 text-muted-foreground text-sm"
      }
    >
      <Link
        to={section ? section.to : "/posts"}
        search={from}
        className={cn(
          "text-link underline-offset-4 hover:underline",
          dense && "inline-flex min-h-10 items-center md:min-h-0 md:py-0.5",
        )}
      >
        {section ? `Back to ${section.name}` : "Back"}
      </Link>
      <span aria-hidden>/</span>
      {heading ? (
        <h1 className="min-w-0 flex-1 wrap-anywhere font-normal text-foreground">
          {title}
        </h1>
      ) : (
        <span className={cn(dense && "min-w-0 flex-1 wrap-anywhere")}>{title}</span>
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
          dense={dense}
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
  const namesHidden = useNsfwNamesHidden(post.data);
  const isLorebook = hasCards && post.data?.kind === "lorebook";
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
  const hasCard = hasCards && data.card != null;
  const isMedia = !isLorebook && !hasCard;
  const isDense = isMedia || hasCard;
  return (
    <main
      className={
        isDense
          ? "flex flex-col gap-2 px-4 pt-2 pb-4 text-sm md:text-xs"
          : "mx-auto max-w-[1360px] px-4 py-6 sm:px-8"
      }
    >
      <Breadcrumb
        title={title}
        id={id}
        section={section}
        search={search}
        aroundSearch={aroundSearch}
        fields={fields}
        from={from}
        dense={isDense}
        heading={isMedia}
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
            onFullSizeChange={onFullSizeChange}
          />
        </CardsOnly>
      ) : (
        <MediaLayout
          post={data}
          title={title}
          fields={fields}
          from={from}
          section={section}
          hasCards={hasCards}
          onFullSizeChange={onFullSizeChange}
          onLoaded={onLoaded}
        />
      )}
    </main>
  );
}

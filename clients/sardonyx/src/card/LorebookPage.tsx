import { type UseQueryResult, useQueries } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { EyeOff } from "lucide-react";
import {
  type MouseEvent,
  type ReactNode,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  BLURRED,
  HiddenText,
  NSFW_CARD_NAME,
  useNsfwHidden,
  useNsfwNamesHidden,
} from "@/app/nsfw";
import { ApiErrorMessage } from "@/components/ApiErrorMessage";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { BATCH, fetchPosts, tileFields } from "@/library/posts";
import type { LorebookAnswer, LorebookDocumentVersion, Post } from "@/post/queries";
import { formatCompare, type PostSearch } from "@/post/search";
import { TextModeProvider, TextModeSwitch, useTextMode } from "@/text/CardText";
import { CardImages, ImagesBar } from "@/text/StyledFrame";
import { imageHosts } from "@/text/styled";
import type { DocumentVersionsState } from "@/versions/useDocumentVersions";
import { VersionBar } from "@/versions/VersionBar";
import {
  EntryFilter,
  EntryList,
  filterEntries,
  type Indexed,
  useEntryFilter,
} from "./EntryList";
import { EntryRow } from "./EntryRow";
import { countsOf, formatNumber, searchText } from "./lorebook";

// linked cards shown in the sidebar before "Show all"
export const INITIAL_LINKED_CARDS = 12;

const SITE = new URL(import.meta.env.BASE_URL, document.baseURI);
const siteUrl = (url: string) => new URL(url, SITE).href;

/** One compact linked card row inside the lorebook sidebar (30 × 40 picture, name, creator). */
function LinkedCardRow({ cardPost }: { cardPost: Post }) {
  const { hidden, reveal } = useNsfwHidden(cardPost);
  const namesHidden = useNsfwNamesHidden(cardPost);
  const thumbnail = cardPost.card?.avatar?.thumbnailUrl ?? cardPost.thumbnailUrl;
  const name = namesHidden ? NSFW_CARD_NAME : cardPost.card?.name || "Unnamed card";
  const creator = !namesHidden ? cardPost.card?.creator : null;

  const picture = (
    <div className="relative h-10 w-[30px] shrink-0 overflow-hidden rounded-[3px] bg-secondary">
      {thumbnail ? (
        <img
          src={siteUrl(thumbnail)}
          alt=""
          width={30}
          height={40}
          loading="lazy"
          className={cn("size-full object-cover", hidden && BLURRED)}
        />
      ) : null}
      {hidden ? (
        <button
          type="button"
          aria-label="Show this post"
          onClick={reveal}
          className="absolute inset-0 flex cursor-pointer items-center justify-center bg-background/55 text-foreground hover:bg-background/35 focus-visible:outline-2 focus-visible:outline-ring"
        >
          <EyeOff className="size-3.5" aria-hidden />
        </button>
      ) : null}
    </div>
  );

  if (hidden) {
    return (
      <div className="flex min-h-10 items-center gap-2">
        {picture}
        <Link
          to="/posts/$id"
          params={{ id: String(cardPost.id) }}
          className="min-w-0 flex-1 text-foreground outline-none hover:text-primary focus-visible:ring-2 focus-visible:ring-ring"
        >
          <span className="block truncate font-semibold">{name}</span>
          {creator ? (
            <span className="block truncate text-[11px] text-muted-foreground">
              {creator}
            </span>
          ) : null}
        </Link>
      </div>
    );
  }

  return (
    <Link
      to="/posts/$id"
      params={{ id: String(cardPost.id) }}
      className="group flex min-h-10 items-center gap-2 text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      {picture}
      <span className="min-w-0 flex-1">
        <span className="block truncate font-semibold group-hover:text-primary">
          {name}
        </span>
        {creator ? (
          <span className="block truncate text-[11px] text-muted-foreground">
            {creator}
          </span>
        ) : null}
      </span>
    </Link>
  );
}

/** Split linked card IDs into the initial 12, then chunks of at most 100 (the API limit). */
function linkedCardChunks(cardIds: readonly number[]): number[][] {
  if (cardIds.length === 0) {
    return [];
  }
  const chunks: number[][] = [cardIds.slice(0, INITIAL_LINKED_CARDS)];
  for (let i = INITIAL_LINKED_CARDS; i < cardIds.length; i += BATCH) {
    chunks.push(cardIds.slice(i, i + BATCH));
  }
  return chunks;
}

/**
 * Cards that link this lorebook, shown in the left details column:
 * small 30 × 40 picture, name, creator. First 12 at once; "Show all" loads
 * the rest in chunks of at most 100 per request with `listed:any`.
 */
export function LinkedCards({
  postId,
  cardIds,
}: {
  postId: number;
  cardIds: readonly number[];
}) {
  const [expandedFor, setExpandedFor] = useState<number | null>(null);
  const expanded = expandedFor === postId;
  const chunks = useMemo(() => linkedCardChunks(cardIds), [cardIds]);
  const activeChunks = expanded ? chunks : chunks.slice(0, 1);
  const fields = tileFields(true);

  const queries = useQueries({
    queries: activeChunks.map((ids) => {
      const query = `id:${ids.join(",")} listed:any`;
      return {
        queryKey: ["lorebook-cards", postId, query, fields],
        queryFn: ({ signal }: { signal: AbortSignal }) =>
          fetchPosts(query, 0, ids.length, fields, signal),
        staleTime: 5 * 60 * 1000,
      };
    }),
  });

  const byId = useMemo(() => {
    const map = new Map<number, Post>();
    for (const q of queries) {
      for (const one of q.data?.results ?? []) {
        if (one.id != null) {
          map.set(one.id, one);
        }
      }
    }
    return map;
  }, [queries]);

  const visibleIds = expanded ? cardIds : cardIds.slice(0, INITIAL_LINKED_CARDS);
  const loadedCards = visibleIds
    .map((cardId) => byId.get(cardId))
    .filter((one): one is Post => one !== undefined);
  const firstError = queries.find((q) => q.isError)?.error;
  const initialPending = queries[0]?.isPending ?? false;
  const loadingMore = expanded && queries.slice(1).some((q) => q.isPending);

  return (
    <section
      aria-label="Linked cards"
      className="flex flex-col gap-1.5 border-border border-t py-2.5"
    >
      <h2 className="font-semibold text-[13px] text-foreground">
        Linked cards
        {cardIds.length > 0 ? (
          <>
            {" "}
            <span className="font-normal text-muted-foreground">
              ({formatNumber(cardIds.length)})
            </span>
          </>
        ) : null}
      </h2>
      {cardIds.length === 0 ? (
        <p className="text-muted-foreground">Not linked to any card.</p>
      ) : (
        <>
          {firstError ? <ApiErrorMessage error={firstError} /> : null}
          {initialPending ? (
            <p className="text-muted-foreground">Loading linked cards…</p>
          ) : (
            <div className="flex flex-col gap-1.5">
              {loadedCards.map((cardPost) => (
                <LinkedCardRow key={cardPost.id} cardPost={cardPost} />
              ))}
            </div>
          )}
          {!expanded && cardIds.length > INITIAL_LINKED_CARDS ? (
            <Button
              type="button"
              variant="outline"
              onClick={() => setExpandedFor(postId)}
              className="mt-0.5 h-10 self-start rounded-md border-control-border text-sm md:h-[26px] md:text-xs"
            >
              Show all
            </Button>
          ) : loadingMore ? (
            <p className="text-muted-foreground">Loading more…</p>
          ) : null}
        </>
      )}
    </section>
  );
}

/**
 * The lorebook entries view inside `/posts/$id` for posts of kind `lorebook`:
 * title + text mode switch, jump link to details below `lg`, filter and kind
 * controls, and virtualized entry rows.
 */
export function LorebookParts({
  post,
  search,
  detailsId,
  answer,
  versionAnswer,
  versions,
  renderRestore,
}: {
  post: Post;
  search: PostSearch;
  detailsId: string;
  answer: UseQueryResult<LorebookAnswer>;
  versionAnswer: UseQueryResult<LorebookDocumentVersion>;
  versions?: DocumentVersionsState;
  renderRestore?(number: number): ReactNode;
}) {
  const id = post.id ?? 0;
  const param = String(id);
  const navigate = useNavigate();
  const { hidden, reveal } = useNsfwHidden(post);
  const viewingVersion = search.version;
  const [mode, setMode] = useTextMode();
  // pictures in Styled only when asked, for this lorebook only
  const [images, setImages] = useState(false);

  const onBackToCurrent = () =>
    navigate({
      to: "/posts/$id",
      params: { id: param },
      search: { ...search, version: undefined, compare: undefined },
      resetScroll: false,
    });

  const onCompareWithCurrent =
    viewingVersion !== undefined && versions?.currentNumber !== undefined
      ? () =>
          navigate({
            to: "/posts/$id",
            params: { id: param },
            search: {
              ...search,
              version: undefined,
              compare: formatCompare(viewingVersion, versions.currentNumber as number),
            },
            resetScroll: false,
          })
      : undefined;

  const writeFilter = useCallback(
    (part: Pick<PostSearch, "filter" | "kind">) =>
      navigate({
        to: "/posts/$id",
        params: { id: param },
        search: { ...search, ...part },
        replace: true,
        resetScroll: false,
      }),
    [navigate, param, search],
  );
  const entryFilter = useEntryFilter(search, writeFilter);
  const { filter, kind } = entryFilter;

  const activeBook =
    viewingVersion !== undefined ? versionAnswer.data?.lorebook : answer.data;
  const lorebook = activeBook?.lorebook;
  const all = useMemo<Indexed[]>(
    () =>
      (lorebook?.entries ?? []).map((entry, index) => ({
        index,
        entry,
        text: searchText(entry),
      })),
    [lorebook],
  );
  const { shown, counts } = useMemo(
    () => filterEntries(all, filter, kind),
    [all, filter, kind],
  );
  const totals = useMemo(() => countsOf(lorebook?.entries ?? []), [lorebook]);
  const linked = useMemo(
    () => imageHosts((lorebook?.entries ?? []).map((entry) => entry.content ?? "")),
    [lorebook],
  );

  const [open, setOpen] = useState<ReadonlySet<number>>(new Set());
  const toggle = (index: number) =>
    setOpen((current) => {
      const next = new Set(current);
      if (!next.delete(index)) {
        next.add(index);
      }
      return next;
    });

  const list = useRef<HTMLDivElement>(null);

  const jumpCleanup = useRef<(() => void) | null>(null);
  useEffect(() => () => jumpCleanup.current?.(), []);

  const onJumpToDetails = (event: MouseEvent<HTMLAnchorElement>) => {
    if (
      event.defaultPrevented ||
      event.button !== 0 ||
      event.metaKey ||
      event.ctrlKey ||
      event.shiftKey ||
      event.altKey
    ) {
      return;
    }
    const target = document.getElementById(detailsId);
    if (!target) {
      return;
    }
    event.preventDefault();
    jumpCleanup.current?.();

    const align = () => {
      const top = Math.max(
        0,
        Math.round(target.getBoundingClientRect().top + window.scrollY) - 8,
      );
      if (Math.abs(window.scrollY - top) > 1) {
        window.scrollTo({ top });
      }
    };

    align();

    let timer: number | undefined;
    let observer: ResizeObserver | undefined;
    const stop = () => {
      if (timer !== undefined) {
        window.clearTimeout(timer);
      }
      observer?.disconnect();
      window.removeEventListener("wheel", stop);
      window.removeEventListener("touchstart", stop);
      window.removeEventListener("keydown", stop);
      if (jumpCleanup.current === stop) {
        jumpCleanup.current = null;
      }
    };
    const scheduleStop = () => {
      if (timer !== undefined) {
        window.clearTimeout(timer);
      }
      timer = window.setTimeout(stop, 300);
    };

    // Keep the details column's top in view while the jump brings the last
    // virtualized entries into view and measures their real heights.
    if (list.current && typeof ResizeObserver !== "undefined") {
      observer = new ResizeObserver(() => {
        align();
        scheduleStop();
      });
      observer.observe(list.current);
    }
    window.addEventListener("wheel", stop, { passive: true });
    window.addEventListener("touchstart", stop, { passive: true });
    window.addEventListener("keydown", stop);
    requestAnimationFrame(() => align());
    scheduleStop();
    jumpCleanup.current = stop;
  };

  if (hidden) {
    return <HiddenText onReveal={reveal} />;
  }
  if (viewingVersion !== undefined) {
    if (versionAnswer.isError) {
      return (
        <div className="flex flex-col items-start gap-3 rounded-md border bg-card p-4">
          <ApiErrorMessage error={versionAnswer.error} />
          <Button type="button" variant="outline" size="sm" onClick={onBackToCurrent}>
            Back to current
          </Button>
        </div>
      );
    }
    if (!versionAnswer.data) {
      return <p className="text-muted-foreground">Loading version {viewingVersion}…</p>;
    }
  } else {
    if (answer.isError) {
      return <ApiErrorMessage error={answer.error} />;
    }
    if (!answer.data) {
      return <p className="text-muted-foreground">Loading the lorebook…</p>;
    }
  }

  return (
    <div className="flex flex-col gap-2">
      {viewingVersion !== undefined && versionAnswer.data ? (
        <VersionBar
          version={versionAnswer.data.version ?? {}}
          currentNumber={versions?.currentNumber}
          onBack={onBackToCurrent}
          onCompareWithCurrent={onCompareWithCurrent}
          restore={renderRestore ? renderRestore(viewingVersion) : undefined}
        />
      ) : null}
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <h1 className="min-w-0 wrap-anywhere font-semibold text-2xl leading-tight md:text-[22px]">
          {lorebook?.name || "Unnamed lorebook"}
        </h1>
        <div className="ml-auto self-center">
          <TextModeSwitch mode={mode} onChange={setMode} />
        </div>
      </div>
      <a
        href={`#${detailsId}`}
        onClick={onJumpToDetails}
        className="inline-flex min-h-10 w-fit items-center text-link text-sm underline-offset-4 hover:underline md:min-h-0 md:text-xs lg:hidden"
      >
        Details and linked cards
      </a>
      <EntryFilter {...entryFilter} counts={counts} />
      {mode === "styled" ? (
        <ImagesBar linked={linked} allowed={images} onAllow={() => setImages(true)} />
      ) : null}
      <p className="text-muted-foreground" aria-live="polite">
        Showing {formatNumber(shown.length)} of {formatNumber(totals.entries)} entries
      </p>
      <TextModeProvider mode={mode}>
        <CardImages allowed={images}>
          <EntryList
            list={list}
            shown={shown}
            keyOf={(one) => one.index}
            isOpen={(one) => open.has(one.index)}
          >
            {(one) => (
              <EntryRow
                numbered={one}
                open={open.has(one.index)}
                onToggle={() => toggle(one.index)}
              />
            )}
          </EntryList>
        </CardImages>
      </TextModeProvider>
    </div>
  );
}

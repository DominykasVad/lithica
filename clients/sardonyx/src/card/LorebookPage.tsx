import { type UseQueryResult, useQueries } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { useWindowVirtualizer } from "@tanstack/react-virtual";
import { EyeOff } from "lucide-react";
import {
  type MouseEvent,
  type ReactNode,
  useCallback,
  useDeferredValue,
  useEffect,
  useLayoutEffect,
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
import { formatCompare, KINDS, type Kind, type PostSearch } from "@/post/search";
import { TextModeProvider, TextModeSwitch, useTextMode } from "@/text/CardText";
import { CardImages, ImagesBar } from "@/text/StyledFrame";
import { imageHosts } from "@/text/styled";
import type { DocumentVersionsState } from "@/versions/useDocumentVersions";
import { VersionBar } from "@/versions/VersionBar";
import { EntryRow } from "./EntryRow";
import { countsOf, formatNumber, isKind, type Numbered, searchText } from "./lorebook";

// how long typing in the filter rests before the URL says it
const WRITE_MS = 300;
// a closed entry's height, until it is measured (30 px from md up, ~56 px below md)
export const ROW_ESTIMATE_DESKTOP = 30;
export const ROW_ESTIMATE_MOBILE = 56;
// linked cards shown in the sidebar before "Show all"
export const INITIAL_LINKED_CARDS = 12;

const SITE = new URL(import.meta.env.BASE_URL, document.baseURI);
const siteUrl = (url: string) => new URL(url, SITE).href;

const KIND_LABELS: Record<Kind, string> = {
  all: "All",
  constant: "Always active",
  selective: "Selective",
  disabled: "Disabled",
};

interface Indexed extends Numbered {
  text: string;
}

/**
 * A row of the list: measured when it is drawn (and watched, by the
 * list's ResizeObserver), and at once when its entry opens or closes, so
 * the rows below move before the next frame.
 */
function MeasuredRow({
  index,
  measure,
  resize,
  open,
  top,
  children,
}: {
  index: number;
  measure(node: Element | null): void;
  resize(index: number, size: number): void;
  open: boolean;
  top: number;
  children: ReactNode;
}) {
  const row = useRef<HTMLDivElement | null>(null);
  const attach = useCallback(
    (node: HTMLDivElement | null) => {
      row.current = node;
      measure(node);
    },
    [measure],
  );
  // when it opens or closes, not when it is drawn: the list has just
  // measured it then, and a second layout per new row slows scrolling
  const was = useRef(open);
  // biome-ignore lint/correctness/useExhaustiveDependencies: measured anew when it opens or closes
  useLayoutEffect(() => {
    if (was.current !== open && row.current) {
      resize(index, row.current.offsetHeight);
    }
    was.current = open;
  }, [open]);
  return (
    <div
      ref={attach}
      data-index={index}
      className="absolute top-0 left-0 w-full"
      style={{ transform: `translateY(${top}px)` }}
    >
      {children}
    </div>
  );
}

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

  // what is typed; the list follows it as soon as it can, the URL once
  // typing rests
  const inUrl = search.filter ?? "";
  const [typed, setTyped] = useState(inUrl);
  // the filter this page last wrote into the URL
  const written = useRef<string | null>(null);
  const [seen, setSeen] = useState(inUrl);
  if (inUrl !== seen) {
    setSeen(inUrl);
    if (inUrl !== written.current) {
      // the URL changed elsewhere (back, a link): show what it says
      setTyped(inUrl);
    }
  }
  const filter = useDeferredValue(typed);
  const kind: Kind = search.kind ?? "all";

  useEffect(() => {
    if (typed === inUrl) {
      return;
    }
    const timer = setTimeout(() => {
      written.current = typed;
      navigate({
        to: "/posts/$id",
        params: { id: param },
        search: { ...search, filter: typed || undefined },
        replace: true,
        resetScroll: false,
      });
    }, WRITE_MS);
    return () => clearTimeout(timer);
  }, [typed, inUrl, search, navigate, param]);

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
  const matching = useMemo(() => {
    const needle = filter.trim().toLowerCase();
    return needle ? all.filter((one) => one.text.includes(needle)) : all;
  }, [all, filter]);
  const counts = useMemo(
    () =>
      Object.fromEntries(
        KINDS.map((one) => [
          one,
          matching.filter((entry) => isKind(entry.entry, one)).length,
        ]),
      ) as Record<Kind, number>,
    [matching],
  );
  const shown = useMemo(
    () =>
      kind === "all" ? matching : matching.filter((one) => isKind(one.entry, kind)),
    [matching, kind],
  );
  const totals = useMemo(() => countsOf(lorebook?.entries ?? []), [lorebook]);
  const hosts = useMemo(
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

  const [isMobile, setIsMobile] = useState(() => window.innerWidth < 768);
  useEffect(() => {
    const onResize = () => setIsMobile(window.innerWidth < 768);
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  const list = useRef<HTMLDivElement>(null);
  const virtualizer = useWindowVirtualizer({
    count: shown.length,
    estimateSize: () => (isMobile ? ROW_ESTIMATE_MOBILE : ROW_ESTIMATE_DESKTOP),
    overscan: 6,
    scrollMargin: list.current?.offsetTop ?? 0,
    getItemKey: (i) => shown[i]?.index ?? i,
  });

  // biome-ignore lint/correctness/useExhaustiveDependencies: re-measure entries when crossing md
  useLayoutEffect(() => {
    virtualizer.measure();
  }, [virtualizer, isMobile]);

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

  const pickKind = (next: Kind) =>
    navigate({
      to: "/posts/$id",
      params: { id: param },
      search: { ...search, kind: next === "all" ? undefined : next },
      replace: true,
      resetScroll: false,
    });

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

  const items = virtualizer.getVirtualItems();
  const scrollMargin = virtualizer.options.scrollMargin;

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
      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1.5">
        <label htmlFor="lorebook-filter" className="sr-only">
          Filter entries by key, name, comment or content
        </label>
        <input
          id="lorebook-filter"
          type="search"
          placeholder="Filter by key or content"
          value={typed}
          onChange={(event) => setTyped(event.target.value)}
          className="h-10 min-w-0 flex-[1_1_260px] rounded-md border border-control-border bg-card px-2.5 text-base text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring md:h-7 md:text-xs"
        />
        {/* biome-ignore lint/a11y/useSemanticElements: a group of toggle buttons, not a form's fieldset */}
        <div
          role="group"
          aria-label="Show"
          className="inline-flex flex-wrap overflow-hidden rounded-md border border-control-border"
        >
          {KINDS.map((one, i) => (
            <button
              key={one}
              type="button"
              aria-pressed={kind === one}
              onClick={() => pickKind(one)}
              className={cn(
                "min-h-10 cursor-pointer px-2.5 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset md:h-[26px] md:min-h-0 md:text-xs",
                i > 0 && "border-control-border border-l",
                kind === one
                  ? "bg-primary font-semibold text-primary-foreground"
                  : "bg-card text-foreground hover:bg-muted",
              )}
            >
              {KIND_LABELS[one]} {formatNumber(counts[one])}
            </button>
          ))}
        </div>
      </div>
      {mode === "styled" ? (
        <ImagesBar hosts={hosts} allowed={images} onAllow={() => setImages(true)} />
      ) : null}
      <p className="text-muted-foreground" aria-live="polite">
        Showing {formatNumber(shown.length)} of {formatNumber(totals.entries)} entries
      </p>
      <TextModeProvider mode={mode}>
        <CardImages allowed={images}>
          <div
            ref={list}
            data-testid="lorebook-entries"
            className="relative border-border border-b"
            style={{
              height: Math.max(virtualizer.getTotalSize(), shown.length ? 0 : 48),
            }}
          >
            {shown.length === 0 ? (
              <p className="border-border border-t px-2 py-3 text-muted-foreground">
                No entry matches this filter.
              </p>
            ) : null}
            {items.map((item) => {
              const one = shown[item.index];
              return one ? (
                <MeasuredRow
                  key={item.key}
                  index={item.index}
                  measure={virtualizer.measureElement}
                  resize={virtualizer.resizeItem}
                  open={open.has(one.index)}
                  top={item.start - scrollMargin}
                >
                  <EntryRow
                    numbered={one}
                    open={open.has(one.index)}
                    onToggle={() => toggle(one.index)}
                  />
                </MeasuredRow>
              ) : null;
            })}
          </div>
        </CardImages>
      </TextModeProvider>
    </div>
  );
}

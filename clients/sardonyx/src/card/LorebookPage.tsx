import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useWindowVirtualizer } from "@tanstack/react-virtual";
import {
  type ReactNode,
  useCallback,
  useDeferredValue,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { HiddenText, useNsfwHidden } from "@/app/nsfw";
import { ApiErrorMessage } from "@/components/ApiErrorMessage";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { useTileLayout, withCaptions } from "@/library/layout";
import { Paging } from "@/library/Paging";
import { PostTile, TilePlaceholder } from "@/library/PostTile";
import { usePerPage } from "@/library/perPage";
import { BATCH, fetchPosts, tileFields } from "@/library/posts";
import type { LibrarySearch } from "@/library/search";
import { lorebookDocumentVersionQuery, lorebookQuery, type Post } from "@/post/queries";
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
// a closed entry's height, until it is measured
const ROW_ESTIMATE = 58;
const CARD_PLACEHOLDERS = 6;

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

/** Cards that link this lorebook, paged as library tiles with `listed:any`. */
function LinkedCards({
  postId,
  cardIds,
  search,
  from,
}: {
  postId: number;
  cardIds: number[];
  search: PostSearch;
  from: LibrarySearch;
}) {
  const [perPage] = usePerPage();
  const pageSize = perPage === "auto" ? BATCH : perPage;
  const grid = useRef<HTMLDivElement>(null);
  const layout = useTileLayout(grid);
  const lastPage = Math.max(0, Math.ceil(cardIds.length / pageSize) - 1);
  const pageIndex = Math.min(Math.floor((search.cardsAt ?? 0) / pageSize), lastPage);
  const offset = pageIndex * pageSize;
  const pageIds = cardIds.slice(offset, offset + pageSize);
  const query = pageIds.length > 0 ? `id:${pageIds.join(",")} listed:any` : "";
  const fields = tileFields(true);

  const cards = useQuery({
    queryKey: ["lorebook-cards", postId, query, fields],
    queryFn: ({ signal }) => fetchPosts(query, 0, pageIds.length, fields, signal),
    enabled: pageIds.length > 0,
  });

  return (
    <section aria-label="Linked cards" className="flex flex-col gap-3">
      <h2 className="font-semibold font-serif text-2xl">
        Linked cards{cardIds.length > 0 ? ` (${formatNumber(cardIds.length)})` : ""}
      </h2>
      {cardIds.length === 0 ? (
        <p className="text-muted-foreground text-sm">Not linked to any card.</p>
      ) : (
        <>
          {cards.isError ? <ApiErrorMessage error={cards.error} /> : null}
          <div
            ref={grid}
            className="grid items-start justify-start"
            style={{
              gridTemplateColumns: `repeat(auto-fill, ${layout.tileWidth}px)`,
              gap: 20,
            }}
          >
            {cards.isPending
              ? Array.from(
                  { length: Math.min(pageIds.length, CARD_PLACEHOLDERS) },
                  (_, i) => (
                    // biome-ignore lint/suspicious/noArrayIndexKey: placeholders have nothing else
                    <TilePlaceholder key={i} layout={layout} />
                  ),
                )
              : (cards.data?.results ?? []).map((cardPost) => (
                  <PostTile
                    key={cardPost.id}
                    post={cardPost}
                    layout={withCaptions(layout, "card")}
                    from={from}
                  />
                ))}
          </div>
          <Paging
            list={{
              to: "/posts/$id",
              params: { id: String(postId) },
              searchAt: (nextAt) => ({
                ...search,
                cardsAt: nextAt || undefined,
              }),
            }}
            page={pageIndex}
            size={pageSize}
            total={cardIds.length}
          />
        </>
      )}
    </section>
  );
}

/**
 * The lorebook view inside `/posts/$id` for posts of kind `lorebook`:
 * every entry found by text and kind (both in the URL), drawn only where
 * it is on screen, followed by the cards that link this book.
 */
export function LorebookParts({
  post,
  search,
  from,
  versions,
  renderRestore,
}: {
  post: Post;
  search: PostSearch;
  from: LibrarySearch;
  versions?: DocumentVersionsState;
  renderRestore?(number: number): ReactNode;
}) {
  const id = post.id ?? 0;
  const param = String(id);
  const navigate = useNavigate();
  const answer = useQuery(lorebookQuery(id));
  const { hidden, reveal } = useNsfwHidden(post);
  const viewingVersion = search.version;
  const versionAnswer = useQuery({
    ...lorebookDocumentVersionQuery(id, viewingVersion ?? 0),
    enabled: !hidden && viewingVersion !== undefined,
  });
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

  const list = useRef<HTMLDivElement>(null);
  const virtualizer = useWindowVirtualizer({
    count: shown.length,
    estimateSize: () => ROW_ESTIMATE,
    overscan: 6,
    scrollMargin: list.current?.offsetTop ?? 0,
    getItemKey: (i) => shown[i]?.index ?? i,
  });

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
        <div className="flex flex-col items-start gap-3 rounded-2xl border bg-card p-6">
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

  const facts = [
    activeBook?.spec ? activeBook.spec.toUpperCase() : null,
    `${formatNumber(totals.entries)} entries`,
    `${formatNumber(totals.characters)} characters`,
    lorebook?.scanDepth == null ? null : `scan depth ${lorebook.scanDepth}`,
    lorebook?.tokenBudget == null ? null : `token budget ${lorebook.tokenBudget}`,
  ].filter(Boolean);
  const items = virtualizer.getVirtualItems();
  const scrollMargin = virtualizer.options.scrollMargin;

  return (
    <div className="flex flex-col gap-5">
      {viewingVersion !== undefined && versionAnswer.data ? (
        <VersionBar
          version={versionAnswer.data.version ?? {}}
          currentNumber={versions?.currentNumber}
          onBack={onBackToCurrent}
          onCompareWithCurrent={onCompareWithCurrent}
          restore={renderRestore ? renderRestore(viewingVersion) : undefined}
        />
      ) : null}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="flex flex-col gap-1">
          <h1 className="font-semibold font-serif text-4xl leading-tight">
            {lorebook?.name || "Unnamed lorebook"}
          </h1>
          <p className="text-muted-foreground">{facts.join(" · ")}</p>
        </div>
        <TextModeSwitch mode={mode} onChange={setMode} />
      </div>
      <div className="flex flex-wrap items-center gap-2.5">
        <label htmlFor="lorebook-filter" className="sr-only">
          Filter entries by key, name, comment or content
        </label>
        <input
          id="lorebook-filter"
          type="search"
          placeholder="Filter by key or content"
          value={typed}
          onChange={(event) => setTyped(event.target.value)}
          className="h-11 min-w-0 flex-[1_1_320px] rounded-xl border border-control-border bg-card px-3.5 text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring"
        />
        {/* biome-ignore lint/a11y/useSemanticElements: a group of toggle buttons, not a form's fieldset */}
        <div role="group" aria-label="Show" className="flex flex-wrap gap-1.5">
          {KINDS.map((one) => (
            <button
              key={one}
              type="button"
              aria-pressed={kind === one}
              onClick={() => pickKind(one)}
              className={cn(
                "h-11 rounded-xl border px-3.5",
                kind === one
                  ? "border-primary bg-accent font-semibold text-accent-foreground"
                  : "border-control-border bg-card",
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
      <p className="text-muted-foreground text-sm" aria-live="polite">
        Showing {formatNumber(shown.length)} of {formatNumber(totals.entries)} entries
      </p>
      <TextModeProvider mode={mode}>
        <CardImages allowed={images}>
          <div
            ref={list}
            data-testid="lorebook-entries"
            className="relative rounded-2xl border bg-card"
            style={{
              height: Math.max(virtualizer.getTotalSize(), shown.length ? 0 : 72),
            }}
          >
            {shown.length === 0 ? (
              <p className="px-4 py-6 text-muted-foreground">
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
                    className={
                      item.index === shown.length - 1 ? "border-b-0" : undefined
                    }
                  />
                </MeasuredRow>
              ) : null;
            })}
          </div>
        </CardImages>
      </TextModeProvider>
      <LinkedCards
        postId={id}
        cardIds={answer.data?.cardIds ?? []}
        search={search}
        from={from}
      />
    </div>
  );
}

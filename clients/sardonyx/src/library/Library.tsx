import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useEffect, useId, useState } from "react";
import { infoQuery } from "@/app/info";
import { NotFound } from "@/app/Shell";
import {
  availableSections,
  kindRedirect,
  type Section,
  scopedQuery,
} from "@/app/sections";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { countFilters } from "@/search/cardFilters";
import { countLibraryFilters } from "@/search/libraryFilters";
import {
  LOREBOOK_SORT_OPTIONS,
  readSort,
  SORT_OPTIONS,
  type SortValue,
  writeSort,
} from "@/search/sort";
import { AutoResults } from "./AutoResults";
import { CardFilterPanel } from "./CardFilterPanel";
import { LibraryFilterPanel } from "./LibraryFilterPanel";
import { PagedResults } from "./PagedResults";
import { type PerPage, usePerPage } from "./perPage";
import { lorebookListFields, tileFields } from "./posts";
import { Failed, ResultsBar } from "./ResultsBar";
import { clearReturnAt, peekReturnAt } from "./returnAt";
import { SearchBox } from "./SearchBox";
import { ShowNsfwSwitch } from "./ShowNsfwSwitch";
import { type LibrarySearch, librarySearch } from "./search";
import { TagMenu } from "./TagMenu";
import { useTileSize } from "./tileSize";

function filterCount(count: number): string {
  return count ? `Filters and tags (${count})` : "Filters and tags";
}

/**
 * A section's post list: the search line, the card filters in Cards, and
 * the results, a page at a time or loaded as they are scrolled to.
 */
export function Library({
  section,
  search: urlSearch,
}: {
  section: Section;
  search: LibrarySearch;
}) {
  const { q = "", at = 0 } = urlSearch;
  const navigate = useNavigate();
  const [perPage, setPerPage] = usePerPage();
  const [tileSize, setTileSize] = useTileSize();
  const info = useQuery(infoQuery);
  // below md the filters fold away behind a button, so the results come first
  const [filtersOpen, setFiltersOpen] = useState(false);
  const filtersId = useId();
  // what the list below the bar counts, told by it as soon as it is mounted
  const [total, setTotal] = useState<number | null>(null);

  // Browser Back after stepping through posts with Previous/Next returns to
  // the list's old history entry; read the note left for this list once on
  // mount and remove any note (matching or for another list) in an effect.
  const [returnNote, setReturnNote] = useState<{
    q: string;
    at: number;
    fromUrlAt: number | undefined;
  } | null>(() => {
    const found = peekReturnAt(section.to, q);
    return found !== null ? { q, at: found, fromUrlAt: urlSearch.at } : null;
  });
  const activeReturnAt =
    returnNote && returnNote.q === q && urlSearch.at === returnNote.fromUrlAt
      ? returnNote.at
      : null;
  const effectiveAt = activeReturnAt ?? at;

  // biome-ignore lint/correctness/useExhaustiveDependencies: consume a return note once when the list opens
  useEffect(() => {
    clearReturnAt();
    if (activeReturnAt === null) {
      return;
    }
    const targetUrlAt =
      perPage === "auto"
        ? activeReturnAt
        : Math.floor(activeReturnAt / perPage) * perPage;
    if (targetUrlAt !== at) {
      navigate({
        to: section.to,
        search: librarySearch(q, targetUrlAt),
        replace: true,
        resetScroll: false,
      });
    } else {
      setReturnNote(null);
    }
  }, []);

  // what is typed but not searched for yet; a new search in the URL replaces it
  const [draft, setDraft] = useState(q);
  const [searched, setSearched] = useState(q);
  if (q !== searched) {
    setSearched(q);
    setDraft(q);
  }

  const hasInfo = info.data !== undefined;
  const infoFailed = !hasInfo && info.isError;
  const modules = info.data?.modules ?? [];
  const hasCards = modules.includes("cards");
  const available = availableSections(modules);

  // sections behind a module wait for GET /info, show its error on failure
  // when there is no cached info, and render Not found when switched off
  if (section.module !== null) {
    if (infoFailed) {
      return (
        <main className="mx-auto max-w-5xl p-6">
          <Failed error={info.error} onRetry={() => void info.refetch()} />
        </main>
      );
    }
    if (!hasInfo) {
      return null;
    }
    if (!modules.includes(section.module)) {
      return <NotFound />;
    }
  }

  // a new search is a new page of history, from the start
  const search = (query: string) => {
    if (hasCards) {
      const redirected = kindRedirect(query, available);
      if (redirected) {
        setDraft(redirected.query);
        navigate({
          to: redirected.section.to,
          search: librarySearch(redirected.query),
        });
        return;
      }
    }
    navigate({ to: section.to, search: librarySearch(query) });
  };

  // a change of mode keeps the place: page mode moves it to its page start
  const choose = (next: PerPage) => setPerPage(next);
  const isLorebooks = section.kind === "lorebook";
  const sortOptions = isLorebooks ? LOREBOOK_SORT_OPTIONS : SORT_OPTIONS;
  const sort = readSort(draft, sortOptions);
  const chooseSort = (next: SortValue) => search(writeSort(draft, next));

  // the fields and kind filter depend on the modules: wait for the site to say
  const known = hasInfo || infoFailed;
  const fields = isLorebooks ? lorebookListFields() : tileFields(hasCards);
  const apiQuery = scopedQuery(q, section, hasCards);
  const showCardFilters = section.kind === "card" && hasCards;
  const showLibraryFilters = section.kind === "media";
  const showFilters = showCardFilters || showLibraryFilters;
  const activeFilters = showCardFilters
    ? countFilters(draft)
    : showLibraryFilters
      ? countLibraryFilters(draft, hasCards)
      : 0;
  const others =
    available.length > 1 ? available.filter((one) => one.to !== section.to) : [];

  return (
    <main className="flex flex-col gap-2.5 px-4 pt-2.5 pb-5 text-sm md:text-xs">
      <h1 className="sr-only">{section.name}</h1>
      <SearchBox value={draft} onChange={setDraft} onSubmit={() => search(draft)}>
        <Button
          type="button"
          variant="outline"
          aria-expanded={filtersOpen}
          aria-controls={filtersId}
          onClick={() => setFiltersOpen((open) => !open)}
          className="h-10 rounded-md px-3 text-sm md:hidden"
        >
          {showFilters ? filterCount(activeFilters) : "Tags"}
        </Button>
        <ShowNsfwSwitch className="ml-auto flex md:hidden" />
      </SearchBox>
      <div className="flex flex-col gap-3 md:flex-row md:items-start md:gap-4">
        <div
          id={filtersId}
          className={cn(
            "flex flex-col rounded-md bg-card px-2.5 md:w-[220px] md:shrink-0",
            !filtersOpen && "max-md:hidden",
          )}
        >
          {showCardFilters ? (
            <CardFilterPanel query={draft} onChange={search} />
          ) : showLibraryFilters ? (
            <LibraryFilterPanel query={draft} hasCards={hasCards} onChange={search} />
          ) : null}
          <TagMenu
            section={section}
            apiQuery={apiQuery}
            draft={draft}
            onSearch={search}
            enabled={known}
          />
        </div>
        <section aria-label="Results" className="flex min-w-0 flex-1 flex-col gap-2.5">
          {/* outside the lists, which are mounted anew for each query and
              mode: its controls keep the keyboard focus */}
          {known ? (
            <ResultsBar
              total={total}
              perPage={perPage}
              onPerPage={choose}
              q={q}
              others={others}
              sort={sort}
              onSort={chooseSort}
              sortOptions={sortOptions}
              tileSize={isLorebooks ? undefined : tileSize}
              onTileSize={isLorebooks ? undefined : setTileSize}
            />
          ) : null}
          {known ? (
            perPage === "auto" ? (
              <AutoResults
                key={`${section.to}\n${apiQuery}\n${fields}`}
                section={section}
                q={q}
                apiQuery={apiQuery}
                at={effectiveAt}
                returnTo={activeReturnAt}
                fields={fields}
                tileSize={isLorebooks ? undefined : tileSize}
                onTotal={setTotal}
              />
            ) : (
              <PagedResults
                section={section}
                q={q}
                apiQuery={apiQuery}
                at={effectiveAt}
                urlAt={at}
                returnTo={activeReturnAt}
                size={perPage}
                fields={fields}
                tileSize={isLorebooks ? undefined : tileSize}
                onTotal={setTotal}
              />
            )
          ) : null}
        </section>
      </div>
    </main>
  );
}

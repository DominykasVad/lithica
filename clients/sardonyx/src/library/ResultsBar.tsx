import { Link } from "@tanstack/react-router";
import { useId } from "react";
import type { Section, SectionPath } from "@/app/sections";
import { ApiErrorMessage } from "@/components/ApiErrorMessage";
import { Select } from "@/components/Select";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import {
  SORT_OPTIONS,
  type SortOption,
  type SortState,
  type SortValue,
} from "@/search/sort";
import { PER_PAGE_CHOICES, type PerPage } from "./perPage";
import { librarySearch } from "./search";
import { TILE_SIZE_LABELS, TILE_SIZES, type TileSize } from "./tileSize";

const LABELS: Record<string, string> = { 50: "50", 100: "100", auto: "Auto load" };

/**
 * How many results there are, links to the other sections, and the list
 * controls (Sort, tile size on dense lists, and per page).
 *
 * Below `md` on dense lists, the bar folds into two rows: result count + Tiles
 * on the first row, and Sort (with its label for screen readers only) + Per
 * page sharing the width on the second; "Same search in" takes its own row
 * when shown.
 */
export function ResultsBar({
  total,
  perPage,
  onPerPage,
  q = "",
  others = [],
  dense = false,
  sort,
  onSort,
  sortOptions = SORT_OPTIONS,
  tileSize,
  onTileSize,
}: {
  total: number | null;
  perPage: PerPage;
  onPerPage(next: PerPage): void;
  q?: string;
  others?: readonly Section[];
  dense?: boolean;
  sort?: SortState;
  onSort?(next: SortValue): void;
  sortOptions?: readonly SortOption[];
  tileSize?: TileSize;
  onTileSize?(next: TileSize): void;
}) {
  const id = useId();

  const count = (
    <p
      className={cn("text-muted-foreground", dense && "max-md:order-1 md:order-1")}
      aria-live="polite"
    >
      {total === null ? (
        "Searching…"
      ) : (
        <>
          <strong className="text-foreground">{total}</strong>{" "}
          {total === 1 ? "result" : "results"}
        </>
      )}
    </p>
  );

  const sameSearch =
    q.trim() && others.length > 0 ? (
      <nav
        aria-label="Same search in"
        className={cn(
          "flex flex-wrap items-center gap-2 text-muted-foreground text-sm",
          dense && "col-span-2 max-md:order-3 md:order-2 md:text-xs",
        )}
      >
        <span>Same search in</span>
        {others.map((other) => (
          <Link
            key={other.to}
            to={other.to}
            search={librarySearch(q)}
            className="text-link underline-offset-4 hover:underline"
          >
            {other.name}
          </Link>
        ))}
      </nav>
    ) : null;

  if (!dense) {
    return (
      <div className="flex flex-wrap items-center gap-3">
        {count}
        {sameSearch}
        <div className="ml-auto flex items-center gap-2 text-sm">
          <label htmlFor={`${id}-per-page`}>Per page</label>
          <Select
            id={`${id}-per-page`}
            value={String(perPage)}
            onChange={(event) => {
              const value = event.target.value;
              onPerPage(value === "auto" ? "auto" : (Number(value) as PerPage));
            }}
            className="h-9 text-sm"
          >
            {PER_PAGE_CHOICES.map((choice) => (
              <option key={choice} value={String(choice)}>
                {LABELS[String(choice)]}
              </option>
            ))}
          </Select>
        </div>
      </div>
    );
  }

  return (
    <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-2 gap-y-2 md:flex md:flex-wrap md:items-center md:gap-x-3.5 md:gap-y-1.5">
      {count}
      {sameSearch}
      {tileSize && onTileSize ? (
        // biome-ignore lint/a11y/useSemanticElements: a group of toggle buttons, not a form's fieldset
        <div
          role="group"
          aria-label="Tile size"
          className="flex shrink-0 items-center justify-end gap-1.5 text-sm max-md:order-2 md:order-4 md:text-xs"
        >
          <span>Tiles</span>
          <span className="inline-flex overflow-hidden rounded-md border border-control-border">
            {TILE_SIZES.map((choice, index) => {
              const active = tileSize === choice;
              return (
                <button
                  key={choice}
                  type="button"
                  aria-pressed={active}
                  onClick={() => onTileSize(choice)}
                  className={cn(
                    "h-10 cursor-pointer px-2 text-xs outline-none focus-visible:relative focus-visible:z-10 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset sm:px-3 sm:text-sm md:h-[26px] md:px-2.5 md:text-xs",
                    index > 0 && "border-control-border border-l",
                    active
                      ? "bg-primary font-semibold text-primary-foreground"
                      : "bg-card text-foreground hover:bg-accent hover:text-accent-foreground",
                  )}
                >
                  {TILE_SIZE_LABELS[choice]}
                </button>
              );
            })}
          </span>
        </div>
      ) : null}
      <div className="col-span-2 flex min-w-0 items-center gap-2 max-md:order-4 md:contents">
        {sort !== undefined && onSort ? (
          <div className="flex min-w-0 flex-1 items-center gap-1.5 text-sm md:order-3 md:ml-auto md:flex-none md:text-xs">
            <label htmlFor={`${id}-sort`} className="max-md:sr-only">
              Sort
            </label>
            <Select
              id={`${id}-sort`}
              value={sort}
              onChange={(event) => {
                const value = event.target.value;
                if (value !== "custom") {
                  onSort(value as SortValue);
                }
              }}
              wrapperClassName="block min-w-0 flex-1 md:inline-block md:flex-none"
              className="h-10 text-base md:h-7 md:text-xs"
            >
              {sort === "custom" ? (
                <option value="custom" disabled>
                  Custom
                </option>
              ) : null}
              {sortOptions.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </Select>
          </div>
        ) : null}
        <div className="flex min-w-0 flex-1 items-center gap-1.5 text-sm md:order-5 md:flex-none md:text-xs">
          <label
            htmlFor={`${id}-per-page`}
            className="shrink-0 whitespace-nowrap text-xs sm:text-sm md:text-xs"
          >
            Per page
          </label>
          <Select
            id={`${id}-per-page`}
            value={String(perPage)}
            onChange={(event) => {
              const value = event.target.value;
              onPerPage(value === "auto" ? "auto" : (Number(value) as PerPage));
            }}
            wrapperClassName="block min-w-0 flex-1 md:inline-block md:flex-none"
            className="h-10 text-base md:h-7 md:text-xs"
          >
            {PER_PAGE_CHOICES.map((choice) => (
              <option key={choice} value={String(choice)}>
                {LABELS[String(choice)]}
              </option>
            ))}
          </Select>
        </div>
      </div>
    </div>
  );
}

export function NoResults({ q }: { q: string }) {
  return (
    <p className="py-12 text-center text-muted-foreground">
      {q ? (
        <>
          Nothing found for <code className="font-mono text-foreground">{q}</code>.
        </>
      ) : (
        "There are no posts yet."
      )}
    </p>
  );
}

export function PastTheEnd({ to, q }: { to: SectionPath; q: string }) {
  return (
    <div className="flex flex-col items-center gap-2 py-12 text-center text-muted-foreground">
      <p>This page is past the end of the results.</p>
      <Link
        to={to}
        search={{ q: q || undefined }}
        className="text-link underline-offset-4 hover:underline"
      >
        Go to the first page
      </Link>
    </div>
  );
}

/** A failure, and a way to try again. */
export function Failed({ error, onRetry }: { error: unknown; onRetry(): void }) {
  return (
    <div className="flex flex-col items-start gap-2">
      <ApiErrorMessage error={error} />
      <Button variant="outline" size="sm" onClick={onRetry}>
        Try again
      </Button>
    </div>
  );
}

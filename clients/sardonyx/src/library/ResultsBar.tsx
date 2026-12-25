import { Link } from "@tanstack/react-router";
import { useId } from "react";
import type { Section, SectionPath } from "@/app/sections";
import { ApiErrorMessage } from "@/components/ApiErrorMessage";
import { Select } from "@/components/Select";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { SORT_OPTIONS, type SortState, type SortValue } from "@/search/sort";
import { PER_PAGE_CHOICES, type PerPage } from "./perPage";
import { librarySearch } from "./search";
import { TILE_SIZE_LABELS, TILE_SIZES, type TileSize } from "./tileSize";

const LABELS: Record<string, string> = { 50: "50", 100: "100", auto: "Auto load" };

/**
 * How many results there are, links to the other sections, and the list
 * controls (tile size on dense lists, and per page).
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
  tileSize?: TileSize;
  onTileSize?(next: TileSize): void;
}) {
  const id = useId();
  return (
    <div
      className={cn(
        "flex flex-wrap items-center",
        dense ? "gap-x-3.5 gap-y-1.5" : "gap-3",
      )}
    >
      <p className="text-muted-foreground" aria-live="polite">
        {total === null ? (
          "Searching…"
        ) : (
          <>
            <strong className="text-foreground">{total}</strong>{" "}
            {total === 1 ? "result" : "results"}
          </>
        )}
      </p>
      {q.trim() && others.length > 0 ? (
        <nav
          aria-label="Same search in"
          className={cn(
            "flex flex-wrap items-center gap-2 text-muted-foreground",
            dense ? "text-sm md:text-xs" : "text-sm",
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
      ) : null}
      <div
        className={cn(
          "ml-auto flex flex-wrap items-center",
          dense ? "gap-x-3.5 gap-y-1.5" : "gap-3",
        )}
      >
        {dense && sort !== undefined && onSort ? (
          <div className="flex items-center gap-1.5 text-sm md:text-xs">
            <label htmlFor={`${id}-sort`}>Sort</label>
            <Select
              id={`${id}-sort`}
              value={sort}
              onChange={(event) => {
                const value = event.target.value;
                if (value !== "custom") {
                  onSort(value as SortValue);
                }
              }}
              className="h-10 text-base md:h-7 md:text-xs"
            >
              {sort === "custom" ? (
                <option value="custom" disabled>
                  Custom
                </option>
              ) : null}
              {SORT_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </Select>
          </div>
        ) : null}
        {dense && tileSize && onTileSize ? (
          // biome-ignore lint/a11y/useSemanticElements: a group of toggle buttons, not a form's fieldset
          <div
            role="group"
            aria-label="Tile size"
            className="flex items-center gap-1.5 text-sm md:text-xs"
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
                      "h-10 cursor-pointer px-3 outline-none focus-visible:relative focus-visible:z-10 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset md:h-[26px] md:px-2.5",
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
        <div
          className={cn(
            "flex items-center gap-1.5",
            dense ? "text-sm md:text-xs" : "gap-2 text-sm",
          )}
        >
          <label htmlFor={`${id}-per-page`}>Per page</label>
          <Select
            id={`${id}-per-page`}
            value={String(perPage)}
            onChange={(event) => {
              const value = event.target.value;
              onPerPage(value === "auto" ? "auto" : (Number(value) as PerPage));
            }}
            className={dense ? "h-10 text-base md:h-7 md:text-xs" : "h-9 text-sm"}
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

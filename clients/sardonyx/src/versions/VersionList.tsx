import type { ReactNode } from "react";
import { ApiErrorMessage } from "@/components/ApiErrorMessage";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { DocumentVersion } from "@/post/queries";
import type { DocumentVersionsState } from "./useDocumentVersions";

const DATE = new Intl.DateTimeFormat("en", { dateStyle: "medium", timeStyle: "short" });

export function formatVersionDate(iso: string | null | undefined): string | null {
  if (!iso) {
    return null;
  }
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? iso : DATE.format(date);
}

/**
 * The list of retained versions of a card or lorebook document:
 * number, date, user, note, "Original" / "Current" marks, View,
 * Compare with current, optional Restore, and "Show older" paging.
 */
export function VersionList({
  state,
  viewing,
  onView,
  onCompareWithCurrent,
  renderRestore,
  compact = false,
}: {
  state: DocumentVersionsState;
  viewing?: number;
  onView(number: number): void;
  onCompareWithCurrent?(number: number): void;
  renderRestore?(version: DocumentVersion): ReactNode;
  compact?: boolean;
}) {
  if (state.isError) {
    return <ApiErrorMessage error={state.error} />;
  }
  if (state.isPending) {
    return <p className="text-muted-foreground text-sm">Loading versions…</p>;
  }
  if (state.versions.length === 0) {
    return <p className="text-muted-foreground text-sm">No versions recorded.</p>;
  }

  return (
    <div className="flex flex-col gap-3">
      <ol className="flex flex-col divide-y rounded-xl border bg-background">
        {state.versions.map((version) => {
          const number = version.number ?? 0;
          const isCurrent = number === state.currentNumber;
          const isOriginal = number === 0;
          const isViewing = viewing === number;
          const date = formatVersionDate(version.creationTime);
          const user = version.user?.name ?? "Anonymous";
          const note = version.note?.trim();

          return (
            <li
              key={number}
              className={cn(
                "flex flex-col gap-2 px-4 py-3",
                !compact && "sm:flex-row sm:items-center sm:justify-between",
                isViewing && "bg-accent/50",
              )}
            >
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-medium text-sm">Version {number}</span>
                  {isCurrent ? (
                    <span className="rounded-full bg-accent px-2 py-0.5 font-medium text-accent-foreground text-xs">
                      Current
                    </span>
                  ) : null}
                  {isOriginal ? (
                    <span className="rounded-full bg-secondary px-2 py-0.5 font-medium text-secondary-foreground text-xs">
                      Original
                    </span>
                  ) : null}
                </div>
                <p className="text-muted-foreground text-xs">
                  {[date, user].filter(Boolean).join(" · ")}
                </p>
                {note ? (
                  <p className="mt-1 break-words text-foreground text-sm">{note}</p>
                ) : null}
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <Button
                  type="button"
                  size="sm"
                  variant={isViewing ? "secondary" : "outline"}
                  onClick={() => onView(number)}
                >
                  View
                </Button>
                {!isCurrent && onCompareWithCurrent ? (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => onCompareWithCurrent(number)}
                  >
                    Compare with current
                  </Button>
                ) : null}
                {renderRestore ? renderRestore(version) : null}
              </div>
            </li>
          );
        })}
      </ol>
      {state.hasNextPage ? (
        <div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={state.isFetchingNextPage}
            onClick={state.fetchNextPage}
          >
            {state.isFetchingNextPage ? "Loading older…" : "Show older"}
          </Button>
        </div>
      ) : null}
    </div>
  );
}

import { type ReactNode, useState } from "react";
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
  onCompare,
  renderRestore,
  compact = false,
}: {
  state: DocumentVersionsState;
  viewing?: number;
  onView(number: number): void;
  onCompareWithCurrent?(number: number): void;
  onCompare?(a: number, b: number): void;
  renderRestore?(version: DocumentVersion): ReactNode;
  compact?: boolean;
}) {
  const [picked, setPicked] = useState<number[]>([]);

  if (state.isError) {
    return <ApiErrorMessage error={state.error} />;
  }
  if (state.isPending) {
    return <p className="text-muted-foreground text-sm">Loading versions…</p>;
  }
  if (state.versions.length === 0) {
    return <p className="text-muted-foreground text-sm">No versions recorded.</p>;
  }

  const canPick = Boolean(onCompare) && state.versions.length >= 2;
  const togglePick = (number: number) =>
    setPicked((current) => {
      if (current.includes(number)) {
        return current.filter((n) => n !== number);
      }
      if (current.length >= 2) {
        return current;
      }
      return [...current, number];
    });

  return (
    <div className="flex flex-col gap-3">
      {canPick ? (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-muted-foreground text-xs">
            {picked.length === 2
              ? `Selected versions ${picked[0]} and ${picked[1]}`
              : "Pick two versions to compare"}
          </span>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={picked.length !== 2}
            onClick={() => {
              if (picked.length === 2 && onCompare) {
                onCompare(picked[0] as number, picked[1] as number);
              }
            }}
          >
            Compare
          </Button>
        </div>
      ) : null}
      <ol
        className={cn(
          "flex flex-col divide-y border bg-background",
          compact ? "rounded-md" : "rounded-xl",
        )}
      >
        {state.versions.map((version) => {
          const number = version.number ?? 0;
          const isCurrent = number === state.currentNumber;
          const isOriginal = number === 0;
          const isViewing = viewing === number;
          const isPicked = picked.includes(number);
          const date = formatVersionDate(version.creationTime);
          const user = version.user?.name ?? "Anonymous";
          const note = version.note?.trim();

          return (
            <li
              key={number}
              className={cn(
                "flex flex-col",
                compact
                  ? "gap-1.5 px-2.5 py-2"
                  : "gap-2 px-4 py-3 sm:flex-row sm:items-center sm:justify-between",
                isViewing && "bg-accent/50",
              )}
            >
              <div className="flex min-w-0 flex-1 items-start gap-2">
                {canPick ? (
                  <input
                    type="checkbox"
                    aria-label={`Select version ${number} to compare`}
                    checked={isPicked}
                    disabled={!isPicked && picked.length >= 2}
                    onChange={() => togglePick(number)}
                    className="mt-0.5 size-4 shrink-0 rounded border-control-border accent-primary"
                  />
                ) : null}
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span
                      className={cn("font-medium", compact ? "text-xs" : "text-sm")}
                    >
                      Version {number}
                    </span>
                    {isCurrent ? (
                      <span className="rounded-full bg-accent px-1.5 py-0.5 font-medium text-[11px] text-accent-foreground">
                        Current
                      </span>
                    ) : null}
                    {isOriginal ? (
                      <span className="rounded-full bg-secondary px-1.5 py-0.5 font-medium text-[11px] text-secondary-foreground">
                        Original
                      </span>
                    ) : null}
                  </div>
                  <p className="text-muted-foreground text-xs">
                    {[date, user].filter(Boolean).join(" · ")}
                  </p>
                  {note ? (
                    <p
                      className={cn(
                        "mt-1 wrap-anywhere text-foreground",
                        compact ? "text-xs" : "text-sm",
                      )}
                    >
                      {note}
                    </p>
                  ) : null}
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <Button
                  type="button"
                  size="sm"
                  variant={isViewing ? "secondary" : "outline"}
                  className={compact ? "h-10 md:h-6 md:px-2 md:text-xs" : undefined}
                  onClick={() => onView(number)}
                >
                  View
                </Button>
                {!isCurrent && onCompareWithCurrent ? (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className={compact ? "h-10 md:h-6 md:px-2 md:text-xs" : undefined}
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

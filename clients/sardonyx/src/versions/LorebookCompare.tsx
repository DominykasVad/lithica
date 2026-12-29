import { useQuery } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { formatNumber } from "@/card/lorebook";
import { ApiErrorMessage } from "@/components/ApiErrorMessage";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { lorebookDocumentVersionQuery } from "@/post/queries";
import { CompareBar } from "./CompareBar";
import {
  diffLorebooks,
  type EntryDiff,
  hasDifferences,
  type LorebookDiffResult,
} from "./lorebookDiff";
import { TextDiff } from "./TextDiff";

const ENTRIES_PER_PAGE = 50;

function EntryDiffCard({ diff }: { diff: EntryDiff }) {
  const oldEntry = diff.oldEntry;
  const newEntry = diff.newEntry;
  const badgeStyle =
    diff.status === "added"
      ? "bg-ok/15 text-ok"
      : diff.status === "removed"
        ? "bg-destructive/15 text-destructive"
        : "bg-accent text-accent-foreground";

  const oldKeys = (oldEntry?.keys ?? []).join("\n");
  const newKeys = (newEntry?.keys ?? []).join("\n");
  const oldSecondary = (oldEntry?.secondaryKeys ?? []).join("\n");
  const newSecondary = (newEntry?.secondaryKeys ?? []).join("\n");

  return (
    <article className="flex flex-col gap-3 rounded-xl border bg-card p-4">
      <div className="flex flex-wrap items-center gap-2">
        <span
          className={cn(
            "rounded-full px-2.5 py-0.5 font-medium text-xs capitalize",
            badgeStyle,
          )}
        >
          {diff.status}
        </span>
        <h3 className="font-semibold text-lg">{diff.title}</h3>
      </div>

      {diff.status === "added" && newEntry ? (
        <div className="flex flex-col gap-3">
          {newKeys ? (
            <div>
              <h4 className="mb-1 text-muted-foreground text-xs uppercase tracking-wide">
                Keys
              </h4>
              <TextDiff oldText="" newText={newKeys} />
            </div>
          ) : null}
          {newSecondary ? (
            <div>
              <h4 className="mb-1 text-muted-foreground text-xs uppercase tracking-wide">
                Secondary keys
              </h4>
              <TextDiff oldText="" newText={newSecondary} />
            </div>
          ) : null}
          <div>
            <h4 className="mb-1 text-muted-foreground text-xs uppercase tracking-wide">
              Content
            </h4>
            <TextDiff oldText="" newText={newEntry.content ?? ""} />
          </div>
        </div>
      ) : null}

      {diff.status === "removed" && oldEntry ? (
        <div className="flex flex-col gap-3">
          {oldKeys ? (
            <div>
              <h4 className="mb-1 text-muted-foreground text-xs uppercase tracking-wide">
                Keys
              </h4>
              <TextDiff oldText={oldKeys} newText="" />
            </div>
          ) : null}
          {oldSecondary ? (
            <div>
              <h4 className="mb-1 text-muted-foreground text-xs uppercase tracking-wide">
                Secondary keys
              </h4>
              <TextDiff oldText={oldSecondary} newText="" />
            </div>
          ) : null}
          <div>
            <h4 className="mb-1 text-muted-foreground text-xs uppercase tracking-wide">
              Content
            </h4>
            <TextDiff oldText={oldEntry.content ?? ""} newText="" />
          </div>
        </div>
      ) : null}

      {diff.status === "changed" && oldEntry && newEntry ? (
        <div className="flex flex-col gap-3">
          {diff.flags.length > 0 ? (
            <ul className="flex flex-wrap gap-2 text-xs">
              {diff.flags.map((flag) => (
                <li
                  key={flag.label}
                  className="rounded-lg border bg-background px-2.5 py-1"
                >
                  <span className="text-muted-foreground">{flag.label}: </span>
                  <span className="text-destructive">{flag.before}</span>
                  <span aria-hidden="true"> → </span>
                  <span className="sr-only"> to </span>
                  <span className="text-ok">{flag.after}</span>
                </li>
              ))}
            </ul>
          ) : null}
          {(oldEntry.name ?? "") !== (newEntry.name ?? "") ? (
            <div>
              <h4 className="mb-1 text-muted-foreground text-xs uppercase tracking-wide">
                Name
              </h4>
              <TextDiff oldText={oldEntry.name ?? ""} newText={newEntry.name ?? ""} />
            </div>
          ) : null}
          {(oldEntry.comment ?? "") !== (newEntry.comment ?? "") ? (
            <div>
              <h4 className="mb-1 text-muted-foreground text-xs uppercase tracking-wide">
                Comment
              </h4>
              <TextDiff
                oldText={oldEntry.comment ?? ""}
                newText={newEntry.comment ?? ""}
              />
            </div>
          ) : null}
          {oldKeys !== newKeys ? (
            <div>
              <h4 className="mb-1 text-muted-foreground text-xs uppercase tracking-wide">
                Keys
              </h4>
              <TextDiff oldText={oldKeys} newText={newKeys} />
            </div>
          ) : null}
          {oldSecondary !== newSecondary ? (
            <div>
              <h4 className="mb-1 text-muted-foreground text-xs uppercase tracking-wide">
                Secondary keys
              </h4>
              <TextDiff oldText={oldSecondary} newText={newSecondary} />
            </div>
          ) : null}
          {(oldEntry.content ?? "") !== (newEntry.content ?? "") ? (
            <div>
              <h4 className="mb-1 text-muted-foreground text-xs uppercase tracking-wide">
                Content
              </h4>
              <TextDiff
                oldText={oldEntry.content ?? ""}
                newText={newEntry.content ?? ""}
              />
            </div>
          ) : null}
          {diff.other.map(({ label, oldText, newText }) => (
            <div key={label}>
              <h4 className="mb-1 text-muted-foreground text-xs">{label}</h4>
              <TextDiff oldText={oldText} newText={newText} />
            </div>
          ))}
        </div>
      ) : null}
    </article>
  );
}

/** What differs between two lorebooks: the book's fields, then its entries by pages. */
export function LorebookDiff({
  diff,
  page,
  onPage,
}: {
  diff: LorebookDiffResult;
  page: number;
  onPage(page: number): void;
}) {
  const pageCount = Math.max(1, Math.ceil(diff.entries.length / ENTRIES_PER_PAGE));
  const currentPage = Math.min(page, pageCount - 1);
  const start = currentPage * ENTRIES_PER_PAGE;
  const visibleEntries = diff.entries.slice(start, start + ENTRIES_PER_PAGE);
  if (!hasDifferences(diff)) {
    return (
      <div className="rounded-2xl border bg-card p-6">
        <p className="text-muted-foreground">No differences.</p>
      </div>
    );
  }
  return (
    <>
      {diff.bookFields.length > 0 ? (
        <div className="flex flex-col gap-5 rounded-2xl border bg-card p-5">
          {diff.bookFields.map((field) => (
            <section key={field.label} className="flex flex-col gap-2">
              <h2 className="font-semibold text-xl">{field.label}</h2>
              <TextDiff oldText={field.oldText} newText={field.newText} />
            </section>
          ))}
        </div>
      ) : null}

      {diff.reordered ? (
        <p className="text-muted-foreground text-sm">
          The entries are in another order.
        </p>
      ) : null}

      {diff.entries.length > 0 ? (
        <section aria-label="Changed entries" className="flex flex-col gap-4">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h2 className="font-semibold text-2xl">
              Entries ({formatNumber(diff.entries.length)} changed)
            </h2>
            <p className="text-muted-foreground text-sm">Matched by {diff.matchedBy}</p>
          </div>
          <div className="flex flex-col gap-3">
            {visibleEntries.map((entry) => (
              <EntryDiffCard key={entry.key} diff={entry} />
            ))}
          </div>
          {pageCount > 1 ? (
            <nav
              aria-label="Changed entries pages"
              className="flex flex-wrap items-center justify-between gap-2"
            >
              <p className="text-muted-foreground text-sm">
                Showing {formatNumber(start + 1)}–
                {formatNumber(start + visibleEntries.length)} of{" "}
                {formatNumber(diff.entries.length)}
              </p>
              <div className="flex gap-2">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={currentPage === 0}
                  onClick={() => onPage(currentPage - 1)}
                >
                  Previous
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={currentPage >= pageCount - 1}
                  onClick={() => onPage(currentPage + 1)}
                >
                  Next
                </Button>
              </div>
            </nav>
          ) : null}
        </section>
      ) : null}
    </>
  );
}

export function LorebookCompare({
  postId,
  a,
  b,
  onBack,
}: {
  postId: number;
  a: number;
  b: number;
  onBack(): void;
}) {
  const [swapped, setSwapped] = useState(false);
  const [page, setPage] = useState(0);
  const left = swapped ? b : a;
  const right = swapped ? a : b;

  const leftQuery = useQuery(lorebookDocumentVersionQuery(postId, left));
  const rightQuery = useQuery(lorebookDocumentVersionQuery(postId, right));

  const diff = useMemo(() => {
    if (!leftQuery.data?.lorebook || !rightQuery.data?.lorebook) {
      return null;
    }
    return diffLorebooks(leftQuery.data.lorebook, rightQuery.data.lorebook);
  }, [leftQuery.data, rightQuery.data]);

  if (leftQuery.isError || rightQuery.isError) {
    return (
      <div className="flex flex-col items-start gap-3 rounded-2xl border bg-card p-6">
        <ApiErrorMessage error={leftQuery.error ?? rightQuery.error} />
        <Button type="button" variant="outline" size="sm" onClick={onBack}>
          Back to current
        </Button>
      </div>
    );
  }
  if (!diff) {
    return (
      <p className="text-muted-foreground">
        Loading versions {left} and {right}…
      </p>
    );
  }

  return (
    <div className="flex flex-col gap-5">
      <CompareBar
        left={left}
        right={right}
        onSwap={() => {
          setSwapped((now) => !now);
          setPage(0);
        }}
        onBack={onBack}
      />
      <LorebookDiff diff={diff} page={page} onPage={setPage} />
    </div>
  );
}

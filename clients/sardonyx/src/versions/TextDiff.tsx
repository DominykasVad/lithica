import { diffLines } from "diff";
import { useMemo, useState } from "react";
import { cn } from "@/lib/utils";
import { LinePictures } from "./LinePictures";

const CONTEXT = 3;
const COLLAPSE_OVER = 6;

export interface DiffLine {
  kind: "added" | "removed" | "unchanged";
  text: string;
}

export type DiffBlock =
  | { type: "lines"; key: string; lines: DiffLine[] }
  | { type: "collapsed"; key: string; lines: DiffLine[] };

function splitLines(text: string): string[] {
  if (text === "") {
    return [];
  }
  const parts = text.split("\n");
  if (parts.length > 1 && parts[parts.length - 1] === "") {
    parts.pop();
  }
  return parts;
}

export function buildDiffBlocks(oldText: string, newText: string): DiffBlock[] {
  const raw: DiffLine[] = [];
  for (const part of diffLines(oldText, newText)) {
    const kind: DiffLine["kind"] = part.added
      ? "added"
      : part.removed
        ? "removed"
        : "unchanged";
    for (const line of splitLines(part.value)) {
      raw.push({ kind, text: line });
    }
  }
  if (raw.length === 0) {
    return [];
  }

  // Group into contiguous runs of unchanged vs changed lines.
  const runs: { unchanged: boolean; lines: DiffLine[] }[] = [];
  for (const line of raw) {
    const unchanged = line.kind === "unchanged";
    const last = runs[runs.length - 1];
    if (last && last.unchanged === unchanged) {
      last.lines.push(line);
    } else {
      runs.push({ unchanged, lines: [line] });
    }
  }

  const blocks: DiffBlock[] = [];
  let blockId = 0;
  for (let i = 0; i < runs.length; i++) {
    const run = runs[i];
    if (!run) {
      continue;
    }
    if (!run.unchanged || run.lines.length <= COLLAPSE_OVER) {
      blocks.push({ type: "lines", key: `b-${blockId++}`, lines: run.lines });
      continue;
    }

    const hasBefore = i > 0;
    const hasAfter = i < runs.length - 1;
    if (hasBefore && hasAfter) {
      blocks.push({
        type: "lines",
        key: `b-${blockId++}`,
        lines: run.lines.slice(0, CONTEXT),
      });
      blocks.push({
        type: "collapsed",
        key: `b-${blockId++}`,
        lines: run.lines.slice(CONTEXT, run.lines.length - CONTEXT),
      });
      blocks.push({
        type: "lines",
        key: `b-${blockId++}`,
        lines: run.lines.slice(run.lines.length - CONTEXT),
      });
    } else if (!hasBefore && hasAfter) {
      blocks.push({
        type: "collapsed",
        key: `b-${blockId++}`,
        lines: run.lines.slice(0, run.lines.length - CONTEXT),
      });
      blocks.push({
        type: "lines",
        key: `b-${blockId++}`,
        lines: run.lines.slice(run.lines.length - CONTEXT),
      });
    } else if (hasBefore && !hasAfter) {
      blocks.push({
        type: "lines",
        key: `b-${blockId++}`,
        lines: run.lines.slice(0, CONTEXT),
      });
      blocks.push({
        type: "collapsed",
        key: `b-${blockId++}`,
        lines: run.lines.slice(CONTEXT),
      });
    } else {
      blocks.push({
        type: "lines",
        key: `b-${blockId++}`,
        lines: run.lines.slice(0, CONTEXT),
      });
      blocks.push({
        type: "collapsed",
        key: `b-${blockId++}`,
        lines: run.lines.slice(CONTEXT, run.lines.length - CONTEXT),
      });
      blocks.push({
        type: "lines",
        key: `b-${blockId++}`,
        lines: run.lines.slice(run.lines.length - CONTEXT),
      });
    }
  }
  return blocks;
}

function DiffLineRow({ line }: { line: DiffLine }) {
  const isAdded = line.kind === "added";
  const isRemoved = line.kind === "removed";
  return (
    <div
      className={cn(
        "flex gap-2 px-3 py-0.5 font-mono text-sm leading-relaxed",
        isAdded && "border-ok border-l-2 bg-ok/15 text-foreground",
        isRemoved && "border-destructive border-l-2 bg-destructive/15 text-foreground",
        !isAdded && !isRemoved && "border-transparent border-l-2 text-muted-foreground",
      )}
    >
      <span
        aria-hidden="true"
        className={cn(
          "w-3 shrink-0 select-none text-center font-semibold",
          isAdded && "text-ok",
          isRemoved && "text-destructive",
        )}
      >
        {isAdded ? "+" : isRemoved ? "\u2212" : " "}
      </span>
      {isAdded ? <span className="sr-only">added </span> : null}
      {isRemoved ? <span className="sr-only">removed </span> : null}
      <span className="min-w-0 flex-1 whitespace-pre-wrap break-words">
        {line.text || "\u00a0"}
      </span>
      <LinePictures line={line.text} />
    </div>
  );
}

/**
 * Line diff of two plain-text strings. Never parses or renders HTML.
 * Unchanged runs longer than 6 lines collapse to 3 lines of context on
 * each side of a change, with a button to expand the hidden lines.
 */
export function TextDiff({
  oldText,
  newText,
  className,
}: {
  oldText: string;
  newText: string;
  className?: string;
}) {
  const blocks = useMemo(() => buildDiffBlocks(oldText, newText), [oldText, newText]);
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set());

  const expand = (key: string) =>
    setExpanded((current) => {
      const next = new Set(current);
      next.add(key);
      return next;
    });

  return (
    <div
      className={cn("overflow-hidden rounded-xl border bg-background py-1", className)}
    >
      {blocks.map((block) => {
        if (block.type === "collapsed" && !expanded.has(block.key)) {
          const count = block.lines.length;
          return (
            <div key={block.key} className="border-y bg-muted/60 px-3 py-1">
              <button
                type="button"
                onClick={() => expand(block.key)}
                className="font-mono text-link text-xs underline-offset-4 hover:underline"
              >
                {count === 1 ? "1 unchanged line" : `${count} unchanged lines`}
              </button>
            </div>
          );
        }
        return (
          <div key={block.key}>
            {block.lines.map((line, i) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: diff lines in order
              <DiffLineRow key={i} line={line} />
            ))}
          </div>
        );
      })}
    </div>
  );
}

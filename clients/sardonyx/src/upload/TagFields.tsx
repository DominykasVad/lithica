import { useQuery } from "@tanstack/react-query";
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp } from "lucide-react";
import { useId, useLayoutEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { categoriesQuery } from "@/post/queries";
import { swatch } from "@/tags/categories";
import { type ChoiceTag, matching } from "./tagChoice";

const FIXED_NOTES = {
  site: "the site keeps this tag",
  typed: "from the Tags field",
} as const;

type Side = "on" | "out";

const TEXTS = {
  on: {
    title: "On the card",
    all: "Leave all out",
    found: "Leave these out",
    empty: "No tags",
  },
  out: {
    title: "Left out",
    all: "Put all on",
    found: "Put these on",
    empty: "Nothing left out",
  },
} as const;

function Row({
  tag,
  side,
  color,
  cardCount,
  onMove,
}: {
  tag: ChoiceTag;
  side: Side;
  color: string | null;
  /** of how many cards, where the tags are of several */
  cardCount: number | null;
  onMove(): void;
}) {
  const [Across, Along] =
    side === "on" ? [ArrowRight, ArrowDown] : [ArrowLeft, ArrowUp];
  return (
    <li className="flex min-h-10 items-center gap-2 pr-1 pl-2.5 md:min-h-[34px]">
      <span
        aria-hidden
        data-color={color ?? undefined}
        className={cn(
          "size-[7px] shrink-0 rounded-full",
          !color && "bg-muted-foreground",
        )}
        style={color ? { backgroundColor: color } : undefined}
      />
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="truncate text-sm" title={tag.name}>
          {tag.name}
        </span>
        {tag.fixed ? (
          <span className="-mt-0.5 truncate text-[11px] text-muted-foreground">
            {FIXED_NOTES[tag.fixed]}
          </span>
        ) : null}
      </span>
      {cardCount !== null ? (
        <span className="shrink-0 text-muted-foreground text-xs">
          <span className="max-md:hidden">
            {tag.cards} of {cardCount} cards
          </span>
          <span className="md:hidden">
            {tag.cards} {tag.cards === 1 ? "card" : "cards"}
          </span>
        </span>
      ) : null}
      {tag.usages === null ? (
        <span className="shrink-0 rounded border border-control-border px-1 text-[11px] text-muted-foreground">
          new
        </span>
      ) : (
        <span
          className="min-w-6 shrink-0 text-right text-muted-foreground text-xs"
          title="Posts with this tag"
        >
          {tag.usages}
        </span>
      )}
      {tag.fixed ? (
        <span className="w-10 shrink-0 md:w-7" />
      ) : (
        <Button
          type="button"
          variant="ghost"
          size="icon"
          data-tag={tag.key}
          aria-label={
            side === "on" ? `Leave out ${tag.name}` : `Put ${tag.name} on the card`
          }
          className="size-10 md:size-7"
          onClick={onMove}
        >
          <Across className="max-md:hidden" />
          <Along className="md:hidden" />
        </Button>
      )}
    </li>
  );
}

/**
 * The two fields of tags, those on the card and those left out, with the
 * buttons that move one or all. After a move the focus goes to the next tag
 * of the field, and what happened is said to screen readers.
 */
export function TagFields({
  on,
  out,
  cardCount = null,
  search = "",
  onMove,
}: {
  on: readonly ChoiceTag[];
  out: readonly ChoiceTag[];
  /** how many cards the tags are of, to say how many have each; null: one */
  cardCount?: number | null;
  /** only the tags this text finds are shown, and moved */
  search?: string;
  onMove(keys: string[], on: boolean): void;
}) {
  const id = useId();
  const root = useRef<HTMLDivElement>(null);
  const categories = useQuery(categoriesQuery);
  const [said, setSaid] = useState("");
  // the tag to focus once a move is drawn; null: its field has none left
  const next = useRef<{ side: Side; key: string | null } | null>(null);

  useLayoutEffect(() => {
    if (!next.current) {
      return;
    }
    const { side, key } = next.current;
    next.current = null;
    const buttons = [
      ...(root.current?.querySelectorAll<HTMLElement>("button[data-tag]") ?? []),
    ];
    const target =
      buttons.find((button) => button.dataset.tag === key) ??
      root.current?.querySelector<HTMLElement>(`button[data-all="${side}"]`);
    target?.focus({ preventScroll: true });
    target?.scrollIntoView({ block: "nearest" });
  });

  const colorOf = (category: string | undefined) =>
    swatch(categories.data?.results?.find((one) => one.name === category)?.color);
  const place = (side: Side) => (side === "on" ? "on the card" : "left out");
  const other = (side: Side): Side => (side === "on" ? "out" : "on");

  const moveOne = (tag: ChoiceTag, side: Side, movable: readonly ChoiceTag[]) => {
    const at = movable.indexOf(tag);
    next.current = {
      side,
      key: (movable[at + 1] ?? movable[at - 1])?.key ?? null,
    };
    setSaid(`${tag.name}: ${place(other(side))}`);
    onMove([tag.key], side === "out");
  };
  const moveAll = (side: Side, movable: readonly ChoiceTag[]) => {
    if (movable.length) {
      setSaid(
        `${movable.length} ${movable.length === 1 ? "tag" : "tags"} ${place(other(side))}`,
      );
      onMove(
        movable.map((tag) => tag.key),
        side === "out",
      );
    }
  };

  const searching = search.trim() !== "";
  const field = (side: Side, all: readonly ChoiceTag[]) => {
    const texts = TEXTS[side];
    const tags = searching ? matching(all, search) : all;
    const movable = tags.filter((tag) => !tag.fixed);
    return (
      <section
        aria-labelledby={`${id}-${side}`}
        className="flex min-h-32 min-w-0 flex-col overflow-hidden rounded-lg border bg-card"
      >
        <div className="flex items-center justify-between gap-2 border-b py-0.5 pr-1 pl-2.5">
          <h3 id={`${id}-${side}`} className="min-w-0 font-semibold text-sm">
            {texts.title}{" "}
            <span className="font-normal text-muted-foreground">
              {searching ? `${tags.length} of ${all.length}` : all.length}
            </span>
          </h3>
          {/* not `disabled`, which would lose the focus */}
          <Button
            type="button"
            variant="ghost"
            size="sm"
            data-all={side}
            aria-disabled={!movable.length}
            className="h-10 aria-disabled:opacity-50 md:h-8"
            onClick={() => moveAll(side, movable)}
          >
            {searching ? texts.found : texts.all}
          </Button>
        </div>
        {tags.length ? (
          <ul className="min-h-0 flex-1 overflow-y-auto overscroll-contain py-0.5">
            {tags.map((tag) => (
              <Row
                key={tag.key}
                tag={tag}
                side={side}
                color={colorOf(tag.category)}
                cardCount={cardCount}
                onMove={() => moveOne(tag, side, movable)}
              />
            ))}
          </ul>
        ) : (
          <p className="p-2.5 text-muted-foreground text-sm">
            {searching ? "No match here" : texts.empty}
          </p>
        )}
      </section>
    );
  };

  return (
    <div
      ref={root}
      className="grid min-h-[16.75rem] flex-1 grid-rows-[minmax(0,1fr)_minmax(0,1fr)] gap-3 md:min-h-32 md:grid-cols-2 md:grid-rows-[minmax(0,1fr)]"
    >
      {field("on", on)}
      {field("out", out)}
      <p role="status" className="sr-only">
        {said}
      </p>
    </div>
  );
}

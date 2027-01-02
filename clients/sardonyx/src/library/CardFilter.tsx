import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useId, useRef } from "react";
import { NSFW_CARD_NAME, useIsNsfwNamesHidden } from "@/app/nsfw";
import { Button } from "@/components/ui/button";
import type { Control } from "@/search/cardFilters";
import { PostPicker } from "@/search/PostPicker";
import { wordTokens } from "@/search/query";
import { fetchPosts, type Post } from "./posts";

const findCards = (query: string, limit: number, signal?: AbortSignal) =>
  fetchPosts(query, 0, limit, "id,nsfw,card", signal);

/** What a field of words searches the cards with. */
const cardSearch = (typed: string) =>
  ["kind:card", "listed:any", ...wordTokens("card-name", typed)].join(" ");

/** The card the pictures are of: a link to it, by its name as far as it can be read. */
function ChosenCard({ id, nameOf }: { id: number; nameOf(post: Post): string }) {
  const posts = useQuery({
    // in `["posts"]`, as every list is: a card renamed is asked for again
    queryKey: ["posts", "card-filter", id],
    queryFn: ({ signal }) => findCards(`id:${id} listed:any`, 1, signal),
    staleTime: 30_000,
  });
  const post = posts.data?.results?.[0];
  return (
    <Link
      to="/posts/$id"
      params={{ id: String(id) }}
      className="wrap-anywhere max-w-full text-link underline-offset-4 hover:underline"
    >
      {post?.card ? nameOf(post) : `Card ${id}`}
    </Link>
  );
}

/** The Library's "Card" filter: only the pictures of one card. */
export function CardFilter({
  control,
  onChange,
}: {
  control: Control<number>;
  onChange(card: number | null): void;
}) {
  const id = useId();
  const group = useRef<HTMLDivElement>(null);
  const isHidden = useIsNsfwNamesHidden();
  const nameOf = (post: Post) =>
    isHidden(post) ? NSFW_CARD_NAME : post.card?.name || "Unnamed card";
  const change = (card: number | null) => {
    // what was used goes away with the change: the focus stays here
    group.current?.focus();
    onChange(card);
  };
  const isSet = control.state === "set";

  return (
    <>
      {isSet ? (
        <span className="text-muted-foreground">Card</span>
      ) : (
        <label htmlFor={id} className="text-muted-foreground">
          Card
        </label>
      )}
      {/* biome-ignore lint/a11y/useSemanticElements: compact row inside the filters grid */}
      <div
        ref={group}
        role="group"
        aria-label="Card filter"
        tabIndex={-1}
        className="flex min-w-0 flex-col gap-1 outline-none"
      >
        {control.state !== "none" ? (
          <div className="flex min-h-10 flex-wrap items-center justify-between gap-x-2 gap-y-1 md:min-h-7">
            {isSet ? (
              <ChosenCard id={control.value} nameOf={nameOf} />
            ) : (
              <span>Custom</span>
            )}
            <Button
              type="button"
              variant="outline"
              onClick={() => change(null)}
              className="h-10 shrink-0 px-2.5 md:h-6 md:px-2 md:text-xs"
            >
              Remove
            </Button>
          </div>
        ) : null}
        {isSet ? null : (
          <PostPicker
            id={id}
            listLabel="Cards"
            placeholder="Words of its name"
            nothingFound="No card found."
            searchFor={cardSearch}
            find={findCards}
            nameOf={nameOf}
            onChoose={change}
            inputClassName="h-10 w-full min-w-0 rounded-md border border-control-border bg-background px-2 text-base text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring md:h-7 md:text-xs"
            // the panel is narrow: the names get more room beside it
            listClassName="md:right-auto md:w-72"
          />
        )}
      </div>
    </>
  );
}

import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useMemo } from "react";
import { NSFW_CARD_NAME, useIsNsfwNamesHidden } from "@/app/nsfw";
import { fetchPosts } from "@/library/posts";
import { outgoingTypedRelationsQuery, type TypedRelation } from "./queries";

const ROLE_ORDER: readonly { type: string; label: string }[] = [
  { type: "avatar-of", label: "avatar" },
  { type: "gallery-of", label: "gallery" },
  { type: "expression-of", label: "expression" },
  { type: "embedded-in", label: "embedded in the file" },
  { type: "archived-from", label: "archived from the text" },
];

const ROLE_LABELS = new Map(ROLE_ORDER.map((role) => [role.type, role.label]));
const ROLE_RANK = new Map(ROLE_ORDER.map((role, index) => [role.type, index]));

/** At most this many cards are listed under "Used in". */
export const MAX_USED_IN_CARDS = 100;

export interface UsedInCard {
  id: number;
  nsfw?: boolean;
  uses: string[];
}

/**
 * Group outgoing typed relations to card posts into one entry per card (at
 * most MAX_USED_IN_CARDS), with distinct human-readable role names in display
 * order.
 */
export function groupUsedInCards(relations: readonly TypedRelation[]): UsedInCard[] {
  const byId = new Map<number, { nsfw?: boolean; types: Set<string> }>();
  for (const relation of relations) {
    const target = relation.post;
    if (target?.id == null || target.kind !== "card") {
      continue;
    }
    let entry = byId.get(target.id);
    if (!entry) {
      if (byId.size >= MAX_USED_IN_CARDS) {
        continue;
      }
      entry = { nsfw: target.nsfw, types: new Set() };
      byId.set(target.id, entry);
    }
    if (relation.type) {
      entry.types.add(relation.type);
    }
  }

  const out: UsedInCard[] = [];
  for (const [id, entry] of byId) {
    const sorted = [...entry.types].sort((a, b) => {
      const rankA = ROLE_RANK.get(a);
      const rankB = ROLE_RANK.get(b);
      if (rankA !== undefined && rankB !== undefined) {
        return rankA - rankB;
      }
      if (rankA !== undefined) {
        return -1;
      }
      if (rankB !== undefined) {
        return 1;
      }
      return 0;
    });
    out.push({
      id,
      nsfw: entry.nsfw,
      uses: sorted.map((type) => ROLE_LABELS.get(type) ?? type),
    });
  }
  return out;
}

/**
 * The cards that use a media picture, shown on the media post page between
 * actions and tags when the cards module is on and at least one card uses it.
 */
export function UsedIn({ postId, hasCards }: { postId: number; hasCards: boolean }) {
  const isNamesHidden = useIsNsfwNamesHidden();
  const relations = useQuery({
    ...outgoingTypedRelationsQuery(postId),
    enabled: hasCards,
  });

  const grouped = useMemo(
    () => groupUsedInCards(relations.data?.results ?? []),
    [relations.data?.results],
  );
  const cardIds = useMemo(() => grouped.map((one) => one.id), [grouped]);
  const query = cardIds.length > 0 ? `id:${cardIds.join(",")} listed:any` : "";

  const cards = useQuery({
    queryKey: ["used-in-cards", postId, query],
    queryFn: ({ signal }) =>
      fetchPosts(query, 0, cardIds.length, "id,card,nsfw", signal),
    enabled: hasCards && cardIds.length > 0,
    staleTime: 5 * 60 * 1000,
  });

  if (!hasCards || grouped.length === 0 || (cards.isPending && !cards.isError)) {
    return null;
  }

  const byId = new Map((cards.data?.results ?? []).map((one) => [one.id, one]));

  return (
    <section
      aria-label="Used in"
      className="flex flex-col gap-1 border-border border-t py-2.5"
    >
      <h2 className="font-semibold text-[13px] text-foreground">Used in</h2>
      <ul className="flex flex-col gap-0.5">
        {grouped.map((entry) => {
          const cardPost = byId.get(entry.id);
          const hidden = isNamesHidden(cardPost ?? { id: entry.id, nsfw: entry.nsfw });
          const label = hidden
            ? NSFW_CARD_NAME
            : cardPost
              ? cardPost.card?.name || "Unnamed card"
              : `Post ${entry.id}`;
          return (
            <li
              key={entry.id}
              className="flex min-h-10 min-w-0 flex-wrap items-baseline gap-x-1.5 md:min-h-0"
            >
              <Link
                to="/posts/$id"
                params={{ id: String(entry.id) }}
                className="inline-flex min-h-10 max-w-full min-w-0 items-center wrap-anywhere text-link underline-offset-4 hover:underline md:min-h-0"
              >
                {label}
              </Link>
              {entry.uses.length > 0 ? (
                <>
                  {" "}
                  <span className="min-w-0 wrap-anywhere text-muted-foreground">
                    {entry.uses.join(", ")}
                  </span>
                </>
              ) : null}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

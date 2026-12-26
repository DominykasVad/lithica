import { useQuery } from "@tanstack/react-query";
import { useIsNsfwNamesHidden } from "@/app/nsfw";
import type { Section } from "@/app/sections";
import { cn } from "@/lib/utils";
import { categoriesQuery } from "@/post/queries";
import {
  collectMenuTags,
  excludedTags,
  groupMenuTags,
  searchTagOnly,
  tagState,
  toggleAddTag,
  toggleExcludeTag,
} from "@/search/tagMenu";
import { BATCH, fetchPosts } from "./posts";

const TAG_MENU_FIELDS = "id,tags,nsfw";

/**
 * The tag menu in the Library and Cards left column: up to 40 tags from the
 * first 100 posts of the search, grouped by category, with excluded plain tags
 * shown first. Stays fixed while scrolling or paging.
 */
export function TagMenu({
  section,
  apiQuery,
  draft,
  onSearch,
  enabled = true,
}: {
  section: Section;
  apiQuery: string;
  draft: string;
  onSearch(next: string): void;
  enabled?: boolean;
}) {
  const isNamesHidden = useIsNsfwNamesHidden();
  const categories = useQuery(categoriesQuery);
  const posts = useQuery({
    queryKey: ["posts", "tag-menu", section.to, apiQuery],
    queryFn: ({ signal }) => fetchPosts(apiQuery, 0, BATCH, TAG_MENU_FIELDS, signal),
    enabled,
    staleTime: 60_000,
  });

  const excluded = excludedTags(draft);
  const excludedSet = new Set(excluded.map((name) => name.toLowerCase()));
  const tags = posts.data?.results
    ? collectMenuTags(posts.data.results, {
        hideCreatorsFor: isNamesHidden,
        excludeNames: excludedSet,
      })
    : [];
  const groups = !categories.isPending
    ? groupMenuTags(tags, categories.data?.results)
    : [];

  return (
    <section
      aria-label="Tags"
      className="flex flex-col gap-1.5 border-border border-t py-2.5 first:border-t-0"
    >
      <h2 className="font-semibold text-[13px] text-foreground">Tags</h2>

      {excluded.length > 0 ? (
        <div className="flex flex-col">
          <h3 className="font-normal text-[11px] text-muted-foreground">Excluded</h3>
          <ul className="flex flex-col">
            {excluded.map((name) => (
              <li
                key={name.toLowerCase()}
                className="flex min-h-10 items-center md:min-h-5"
              >
                <button
                  type="button"
                  aria-label={`Exclude ${name}`}
                  aria-pressed
                  onClick={() => onSearch(toggleExcludeTag(draft, [name]))}
                  className="flex h-10 w-8 shrink-0 cursor-pointer items-center justify-center rounded bg-accent font-semibold text-accent-foreground text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring md:h-5 md:w-[18px] md:text-[13px]"
                >
                  −
                </button>
                <button
                  type="button"
                  onClick={() => onSearch(searchTagOnly(draft, name))}
                  className="flex h-10 min-w-0 flex-1 cursor-pointer items-center rounded px-1 text-left text-foreground outline-none hover:text-primary focus-visible:ring-2 focus-visible:ring-ring md:h-5 md:px-0.5"
                >
                  <span className="truncate">{name}</span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {posts.isError ? (
        <p className="text-muted-foreground text-xs">Tags could not be loaded.</p>
      ) : posts.isPending || (posts.data !== undefined && categories.isPending) ? (
        <p className="text-muted-foreground text-xs">Loading tags…</p>
      ) : groups.length === 0 && excluded.length === 0 ? (
        <p className="text-muted-foreground text-xs">No tags.</p>
      ) : (
        groups.map((group) => (
          <div key={group.name} className="flex flex-col">
            <h3 className="flex items-center gap-1.5 font-normal text-[11px] text-muted-foreground">
              <span
                aria-hidden
                data-color={group.color ?? undefined}
                className={cn(
                  "size-[7px] shrink-0 rounded-full",
                  !group.color && "bg-muted-foreground",
                )}
                style={group.color ? { backgroundColor: group.color } : undefined}
              />
              {group.name || "no category"}
            </h3>
            <ul className="flex flex-col">
              {group.tags.map((tag) => {
                const state = tagState(draft, tag.names);
                return (
                  <li
                    key={tag.name.toLowerCase()}
                    className="flex min-h-10 items-center md:min-h-5"
                  >
                    <button
                      type="button"
                      aria-label={`Add ${tag.name}`}
                      aria-pressed={state.added}
                      onClick={() => onSearch(toggleAddTag(draft, tag.names))}
                      className={cn(
                        "flex h-10 w-8 shrink-0 cursor-pointer items-center justify-center rounded text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring md:h-5 md:w-[18px] md:text-[13px]",
                        state.added
                          ? "bg-accent font-semibold text-accent-foreground"
                          : "text-muted-foreground hover:text-foreground",
                      )}
                    >
                      +
                    </button>
                    <button
                      type="button"
                      aria-label={`Exclude ${tag.name}`}
                      aria-pressed={state.excluded}
                      onClick={() => onSearch(toggleExcludeTag(draft, tag.names))}
                      className={cn(
                        "flex h-10 w-8 shrink-0 cursor-pointer items-center justify-center rounded text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring md:h-5 md:w-[18px] md:text-[13px]",
                        state.excluded
                          ? "bg-accent font-semibold text-accent-foreground"
                          : "text-muted-foreground hover:text-foreground",
                      )}
                    >
                      −
                    </button>
                    <button
                      type="button"
                      onClick={() => onSearch(searchTagOnly(draft, tag.name))}
                      className="flex h-10 min-w-0 flex-1 cursor-pointer items-center gap-1.5 rounded px-1 text-left text-foreground outline-none hover:text-primary focus-visible:ring-2 focus-visible:ring-ring md:h-5 md:px-0.5"
                    >
                      <span className="truncate">{tag.name}</span>
                      <span className="shrink-0 text-[11px] text-muted-foreground">
                        {tag.usages}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>
        ))
      )}
    </section>
  );
}

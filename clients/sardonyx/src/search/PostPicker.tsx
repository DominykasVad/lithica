import { useQuery } from "@tanstack/react-query";
import { type KeyboardEvent, useState } from "react";
import { ApiErrorMessage } from "@/components/ApiErrorMessage";
import { cn } from "@/lib/utils";
import type { Post } from "@/post/queries";
import { DEBOUNCE_MS, nextOption, useDebounced } from "./CompletionInput";

const RESULTS = 20;

/**
 * A field that finds posts by words of their name while typing, the newest
 * ones while it is empty: a combobox, as `CompletionInput` is. Its label is
 * the caller's.
 */
export function PostPicker({
  id,
  listLabel,
  placeholder,
  nothingFound,
  searchFor,
  find,
  nameOf,
  noteOf,
  isOff,
  onChoose,
  inputClassName,
  listClassName,
}: {
  /** the input's id, for its label */
  id: string;
  listLabel: string;
  placeholder: string;
  nothingFound: string;
  /** the query that finds what is typed */
  searchFor(typed: string): string;
  find(
    query: string,
    limit: number,
    signal: AbortSignal,
  ): Promise<{ results?: Post[] }>;
  nameOf(post: Post): string;
  /** said of a post at the end of its line */
  noteOf?(post: Post): string;
  /** shown, and not to be chosen */
  isOff?(id: number): boolean;
  onChoose(id: number): void;
  inputClassName?: string;
  listClassName?: string;
}) {
  const listId = `${id}-found`;
  const [typed, setTyped] = useState("");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const query = searchFor(typed);
  const asked = useDebounced(query, DEBOUNCE_MS);
  const posts = useQuery({
    queryKey: ["posts", "picker", asked],
    queryFn: ({ signal }) => find(asked, RESULTS, signal),
    enabled: open,
    staleTime: 30_000,
  });
  // only what was asked for the words as they are now
  const answer = open && asked === query ? posts.data?.results : undefined;
  const found = (answer ?? []).filter((post) => post.id !== undefined);

  const close = () => {
    setOpen(false);
    setActive(-1);
  };
  const choose = (chosen: number | undefined) => {
    if (chosen !== undefined && !isOff?.(chosen)) {
      setTyped("");
      close();
      onChoose(chosen);
    }
  };
  const keyDown = (event: KeyboardEvent) => {
    const { key } = event;
    if (key === "ArrowDown" || key === "ArrowUp") {
      event.preventDefault();
      setOpen(true);
      if (found.length > 0) {
        setActive((now) => nextOption(key, now, found.length));
      }
    } else if ((key === "Enter" || key === "Tab") && open && active >= 0) {
      event.preventDefault();
      choose(found[active]?.id);
    } else if (key === "Escape" && open) {
      event.preventDefault();
      close();
    }
  };

  return (
    <>
      <div className="relative min-w-0">
        <input
          id={id}
          type="text"
          role="combobox"
          aria-expanded={found.length > 0}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={
            active >= 0 && active < found.length ? `${listId}-${active}` : undefined
          }
          autoComplete="off"
          spellCheck={false}
          placeholder={placeholder}
          value={typed}
          onChange={(event) => {
            setTyped(event.target.value);
            setOpen(true);
            setActive(-1);
          }}
          onFocus={() => setOpen(true)}
          onClick={() => setOpen(true)}
          onKeyDown={keyDown}
          onBlur={close}
          className={inputClassName}
        />
        <div
          id={listId}
          role="listbox"
          aria-label={listLabel}
          hidden={found.length === 0}
          className={cn(
            "absolute top-full right-0 left-0 z-20 mt-1 max-h-80 overflow-auto rounded-xl border bg-popover p-1 text-popover-foreground shadow-md",
            listClassName,
          )}
        >
          {found.map((post, index) => {
            const off = isOff?.(post.id ?? 0) ?? false;
            return (
              // biome-ignore lint/a11y/useFocusableInteractive lint/a11y/useKeyWithClickEvents: an option of the combobox: the focus stays in the input, whose keys choose it (aria-activedescendant)
              <div
                key={post.id}
                id={`${listId}-${index}`}
                ref={(node) => {
                  if (index === active) {
                    node?.scrollIntoView?.({ block: "nearest" });
                  }
                }}
                role="option"
                aria-selected={index === active}
                aria-disabled={off || undefined}
                // keeps the focus in the input, so the list stays open
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => choose(post.id)}
                className={cn(
                  "flex min-h-10 items-center gap-2 rounded-lg px-3 py-1.5 text-sm md:min-h-8",
                  index === active && "bg-accent text-accent-foreground",
                  off ? "text-muted-foreground" : "cursor-pointer hover:bg-muted",
                )}
              >
                <span className="wrap-anywhere min-w-0">{nameOf(post)}</span>
                <span className="shrink-0 text-muted-foreground text-xs">
                  #{post.id}
                </span>
                {noteOf ? (
                  <span className="ml-auto shrink-0 text-muted-foreground text-xs">
                    {noteOf(post)}
                  </span>
                ) : null}
              </div>
            );
          })}
        </div>
      </div>
      <p role="status" className="text-muted-foreground text-xs empty:hidden">
        {answer && found.length === 0 ? nothingFound : null}
      </p>
      {open && posts.isError ? <ApiErrorMessage error={posts.error} /> : null}
    </>
  );
}

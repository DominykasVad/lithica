import { useQuery } from "@tanstack/react-query";
import { type KeyboardEvent, useId, useState } from "react";
import { ApiErrorMessage } from "@/components/ApiErrorMessage";
import { cn } from "@/lib/utils";
import { DEBOUNCE_MS, nextOption, useDebounced } from "@/search/CompletionInput";
import { lorebookSearch } from "./cardBooks";
import { FIELD } from "./EditDetails";
import { entriesText } from "./lorebook";
import { lorebookPosts, useLorebookName } from "./useLinkedBooks";

const RESULTS = 20;

/**
 * A field that finds lorebooks by words of their name while typing, the
 * newest ones while it is empty: a combobox, as `CompletionInput` is.
 */
export function LorebookPicker({
  linked,
  onChoose,
}: {
  /** shown, and not to be chosen again */
  linked: readonly number[];
  onChoose(id: number): void;
}) {
  const id = useId();
  const listId = `${id}-lorebooks`;
  const nameOf = useLorebookName();
  const [typed, setTyped] = useState("");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const query = lorebookSearch(typed);
  const asked = useDebounced(query, DEBOUNCE_MS);
  const posts = useQuery({
    queryKey: ["posts", "lorebook-picker", asked],
    queryFn: ({ signal }) => lorebookPosts(asked, RESULTS, signal),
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
    if (chosen !== undefined && !linked.includes(chosen)) {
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
    <div className="flex max-w-xl flex-col gap-1.5">
      <label htmlFor={id} className="font-semibold text-sm">
        Link a lorebook
      </label>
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
          placeholder="Words of its name"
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
          className={FIELD}
        />
        <div
          id={listId}
          role="listbox"
          aria-label="Lorebooks"
          hidden={found.length === 0}
          className="absolute top-full right-0 left-0 z-20 mt-1 max-h-80 overflow-auto rounded-xl border bg-popover p-1 text-popover-foreground shadow-md"
        >
          {found.map((post, index) => {
            const isLinked = linked.includes(post.id ?? 0);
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
                aria-disabled={isLinked || undefined}
                // keeps the focus in the input, so the list stays open
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => choose(post.id)}
                className={cn(
                  "flex min-h-10 items-center gap-2 rounded-lg px-3 py-1.5 text-sm md:min-h-8",
                  index === active && "bg-accent text-accent-foreground",
                  isLinked ? "text-muted-foreground" : "cursor-pointer hover:bg-muted",
                )}
              >
                <span className="wrap-anywhere min-w-0">{nameOf(post)}</span>
                <span className="shrink-0 text-muted-foreground text-xs">
                  #{post.id}
                </span>
                <span className="ml-auto shrink-0 text-muted-foreground text-xs">
                  {isLinked ? "Linked" : entriesText(post.lorebook?.entryCount ?? 0)}
                </span>
              </div>
            );
          })}
        </div>
      </div>
      <p role="status" className="text-muted-foreground text-xs empty:hidden">
        {answer && found.length === 0 ? "No lorebook found." : null}
      </p>
      {open && posts.isError ? <ApiErrorMessage error={posts.error} /> : null}
    </div>
  );
}

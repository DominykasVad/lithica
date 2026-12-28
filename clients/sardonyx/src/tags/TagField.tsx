import { useQuery } from "@tanstack/react-query";
import { X } from "lucide-react";
import {
  type ClipboardEvent,
  type KeyboardEvent,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { type TagFieldMode, useSetting } from "@/app/settings";
import { cn } from "@/lib/utils";
import { parseTags } from "@/post/edit";
import { categoriesQuery } from "@/post/queries";
import {
  CompletionInput,
  CompletionListbox,
  type SuggestedTag,
  useTagSuggestions,
} from "@/search/CompletionInput";
import { escapeValue } from "@/search/query";
import { swatch } from "./categories";

export type { TagFieldMode };

/** How the tag edit field shows tags, a setting (src/app/settings.tsx). */
export function useTagFieldMode(): [TagFieldMode, (next: TagFieldMode) => void] {
  return useSetting("tagField");
}

const MODES = [
  { id: "clouds", label: "Tags" },
  { id: "text", label: "Text" },
] as const satisfies readonly { id: TagFieldMode; label: string }[];

/** The tags list plus whatever is half-typed, as space-separated text. */
function combineTags(committed: readonly string[], typed: string): string {
  const trimmed = typed.trim();
  if (!trimmed) {
    return committed.join(" ");
  }
  return committed.length ? `${committed.join(" ")} ${trimmed}` : trimmed;
}

/** Split text on spaces, commas and line breaks into non-empty tag names. */
function splitNames(text: string): string[] {
  return text.split(/[\s,]+/).filter(Boolean);
}

/** Append names not already present (ignoring case); returns the new list and what was added. */
function appendUnique(
  current: readonly string[],
  incoming: readonly string[],
): { next: string[]; added: string[] } {
  const seen = new Set(current.map((name) => name.toLowerCase()));
  const added: string[] = [];
  for (const name of incoming) {
    const key = name.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      added.push(name);
    }
  }
  return { next: added.length ? [...current, ...added] : [...current], added };
}

export interface KnownTag {
  names?: string[];
  category?: string;
}

/**
 * Tag editor field: either wrapping tag "clouds" with remove buttons and an
 * inline input, or the plain space-separated CompletionInput. The value stays
 * space-separated tag names in both modes, and switching keeps every tag,
 * including half-typed text.
 */
export function TagField({
  id,
  value,
  onChange,
  label = "Tags",
  knownTags,
  placeholder,
  className,
}: {
  /** the input's id, for its label */
  id: string;
  value: string;
  onChange(next: string): void;
  label?: string;
  /** tags whose category is already known (e.g. the post's own tags) */
  knownTags?: readonly KnownTag[];
  placeholder?: string;
  className?: string;
}) {
  const [mode, setMode] = useTagFieldMode();
  const listId = `${id}-tags`;
  const categories = useQuery(categoriesQuery);

  const [committed, setCommitted] = useState<string[]>(() => parseTags(value));
  const [inputText, setInputText] = useState("");
  const [dismissed, setDismissed] = useState(false);
  const [active, setActive] = useState(-1);
  const [announcement, setAnnouncement] = useState("");
  const [learnedCategories, setLearnedCategories] = useState<Record<string, string>>(
    {},
  );

  // Track the last value emitted by clouds mode so external resets (e.g. 409 Reload)
  // re-sync committed tags without turning half-typed text into a cloud on keystrokes.
  const lastEmitted = useRef(value);
  const [syncedValue, setSyncedValue] = useState(value);
  if (value !== syncedValue) {
    setSyncedValue(value);
    if (value !== lastEmitted.current) {
      lastEmitted.current = value;
      setCommitted(parseTags(value));
      setInputText("");
      setDismissed(false);
      setActive(-1);
    }
  }

  const rootRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const pointerDownRef = useRef(false);
  const pendingBlurCommitRef = useRef(false);
  const blurTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const commitPendingRef = useRef<() => void>(() => {});
  // After removing a cloud, focus the next remove button, or the input if none left.
  const focusAfterRemove = useRef<{ nextTag: string | null } | null>(null);

  useEffect(() => {
    const onPointerDown = () => {
      pointerDownRef.current = true;
    };
    const onPointerRelease = () => {
      pointerDownRef.current = false;
      if (!pendingBlurCommitRef.current) {
        return;
      }
      pendingBlurCommitRef.current = false;
      if (blurTimerRef.current !== null) {
        clearTimeout(blurTimerRef.current);
      }
      // Wait until after the release's click event has dispatched so
      // converting typed text to a cloud never shifts a button out from
      // under the pointer between press and release (mouse click or tap).
      blurTimerRef.current = setTimeout(() => {
        blurTimerRef.current = null;
        commitPendingRef.current();
      }, 0);
    };
    window.addEventListener("pointerdown", onPointerDown, true);
    window.addEventListener("pointerup", onPointerRelease, true);
    window.addEventListener("pointercancel", onPointerRelease, true);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown, true);
      window.removeEventListener("pointerup", onPointerRelease, true);
      window.removeEventListener("pointercancel", onPointerRelease, true);
      if (blurTimerRef.current !== null) {
        clearTimeout(blurTimerRef.current);
        blurTimerRef.current = null;
      }
    };
  }, []);

  useLayoutEffect(() => {
    if (!focusAfterRemove.current) {
      return;
    }
    const { nextTag } = focusAfterRemove.current;
    focusAfterRemove.current = null;
    if (nextTag !== null) {
      const buttons = [
        ...(rootRef.current?.querySelectorAll<HTMLButtonElement>(
          "button[data-remove-tag]",
        ) ?? []),
      ];
      const target = buttons.find((button) => button.dataset.removeTag === nextTag);
      if (target) {
        target.focus();
        return;
      }
    }
    inputRef.current?.focus();
  });

  const knownCategoryMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const tag of knownTags ?? []) {
      if (!tag.category) {
        continue;
      }
      for (const name of tag.names ?? []) {
        map.set(name.toLowerCase(), tag.category);
      }
    }
    return map;
  }, [knownTags]);

  const colorOf = (name: string): string | null => {
    const key = name.toLowerCase();
    const category = learnedCategories[key] ?? knownCategoryMap.get(key);
    if (!category) {
      return null;
    }
    return swatch(
      categories.data?.results?.find((one) => one.name === category)?.color,
    );
  };

  const trimmedInput = inputText.trim();
  const prefix =
    mode === "clouds" && !dismissed && trimmedInput !== ""
      ? escapeValue(trimmedInput)
      : "";
  const rawSuggestions = useTagSuggestions(prefix);
  const existingKeys = useMemo(
    () => new Set(committed.map((name) => name.toLowerCase())),
    [committed],
  );
  const suggestions = useMemo(
    () =>
      rawSuggestions.filter((tag) => {
        const name = tag.names?.[0];
        return name ? !existingKeys.has(name.toLowerCase()) : false;
      }),
    [rawSuggestions, existingKeys],
  );
  const open = suggestions.length > 0;

  const emit = (nextCommitted: string[], nextInput: string) => {
    const nextValue = combineTags(nextCommitted, nextInput);
    lastEmitted.current = nextValue;
    setCommitted(nextCommitted);
    setInputText(nextInput);
    if (nextValue !== value) {
      onChange(nextValue);
    }
  };

  const announceAdded = (added: readonly string[]) => {
    if (added.length === 1) {
      setAnnouncement(`Added ${added[0]}`);
    } else if (added.length > 1) {
      setAnnouncement(`Added ${added.length} tags`);
    }
  };

  const learnFromSuggestions = (names: readonly string[]) => {
    const updates: Record<string, string> = {};
    for (const name of names) {
      const match = rawSuggestions.find(
        (tag) => tag.names?.[0]?.toLowerCase() === name.toLowerCase(),
      );
      if (match?.category) {
        updates[name.toLowerCase()] = match.category;
      }
    }
    if (Object.keys(updates).length > 0) {
      setLearnedCategories((prev) => ({ ...prev, ...updates }));
    }
  };

  const addNames = (names: readonly string[], nextInput = "") => {
    if (names.length === 0) {
      if (nextInput !== inputText) {
        emit(committed, nextInput);
      }
      return;
    }
    learnFromSuggestions(names);
    const { next, added } = appendUnique(committed, names);
    emit(next, nextInput);
    setDismissed(false);
    setActive(-1);
    announceAdded(added);
  };

  const chooseSuggestion = (tag: SuggestedTag) => {
    const name = tag.names?.[0];
    if (!name) {
      return;
    }
    if (tag.category) {
      setLearnedCategories((prev) => ({
        ...prev,
        [name.toLowerCase()]: tag.category as string,
      }));
    }
    const { next, added } = appendUnique(committed, [name]);
    emit(next, "");
    setDismissed(false);
    setActive(-1);
    announceAdded(added);
  };

  const removeAt = (index: number, moveFocus: boolean) => {
    const removed = committed[index];
    if (removed === undefined) {
      return;
    }
    const next = committed.filter((_, i) => i !== index);
    if (moveFocus) {
      focusAfterRemove.current = { nextTag: next[index] ?? null };
    }
    emit(next, inputText);
    setAnnouncement(`Removed ${removed}`);
  };

  const switchMode = (nextMode: TagFieldMode) => {
    if (nextMode === mode) {
      return;
    }
    pendingBlurCommitRef.current = false;
    if (blurTimerRef.current !== null) {
      clearTimeout(blurTimerRef.current);
      blurTimerRef.current = null;
    }
    if (nextMode === "clouds") {
      // Re-parse the current text value into clouds.
      const parsed = parseTags(value);
      const joined = parsed.join(" ");
      lastEmitted.current = joined;
      setCommitted(parsed);
      setInputText("");
      setDismissed(false);
      setActive(-1);
      if (joined !== value) {
        onChange(joined);
      }
    } else {
      // Switching to text keeps all committed tags plus any half-typed text.
      const combined = combineTags(committed, inputText);
      lastEmitted.current = combined;
      if (combined !== value) {
        onChange(combined);
      }
    }
    setMode(nextMode);
  };

  const handleInputChange = (raw: string, composing: boolean) => {
    setDismissed(false);
    setActive(-1);
    if (!composing && /[\s,]/.test(raw)) {
      const endsWithSep = /[\s,]$/.test(raw);
      const parts = raw.split(/[\s,]+/);
      if (endsWithSep) {
        addNames(parts.filter(Boolean), "");
      } else {
        const trailing = parts.pop() ?? "";
        addNames(parts.filter(Boolean), trailing);
      }
      return;
    }
    emit(committed, raw);
  };

  const handlePaste = (event: ClipboardEvent<HTMLInputElement>) => {
    const pasted = event.clipboardData.getData("text");
    if (!pasted || !/[\s,]/.test(pasted)) {
      return;
    }
    event.preventDefault();
    const el = event.currentTarget;
    const start = el.selectionStart ?? inputText.length;
    const end = el.selectionEnd ?? inputText.length;
    const combined = inputText.slice(0, start) + pasted + inputText.slice(end);
    addNames(splitNames(combined), "");
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing) {
      return;
    }
    if (event.key === "Enter") {
      // Enter never submits the enclosing form.
      event.preventDefault();
      const chosen = open && active >= 0 ? suggestions[active] : undefined;
      if (chosen) {
        chooseSuggestion(chosen);
      } else if (trimmedInput !== "") {
        addNames(splitNames(trimmedInput), "");
      } else {
        setDismissed(true);
        setActive(-1);
      }
      return;
    }
    if (event.key === " " || event.key === ",") {
      event.preventDefault();
      if (trimmedInput !== "") {
        addNames(splitNames(trimmedInput), "");
      }
      return;
    }
    if (event.key === "Backspace" && inputText === "" && committed.length > 0) {
      event.preventDefault();
      removeAt(committed.length - 1, false);
      return;
    }
    if (!open) {
      return;
    }
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const count = suggestions.length;
      setActive((current) =>
        event.key === "ArrowDown"
          ? (current + 1) % count
          : current <= 0
            ? count - 1
            : current - 1,
      );
    } else if (event.key === "Tab" && active >= 0 && suggestions[active]) {
      event.preventDefault();
      chooseSuggestion(suggestions[active]);
    } else if (event.key === "Escape") {
      event.preventDefault();
      setDismissed(true);
      setActive(-1);
    }
  };

  commitPendingRef.current = () => {
    if (document.activeElement !== inputRef.current && trimmedInput !== "") {
      addNames(splitNames(trimmedInput), "");
    }
  };

  const handleFocus = () => {
    pendingBlurCommitRef.current = false;
    if (blurTimerRef.current !== null) {
      clearTimeout(blurTimerRef.current);
      blurTimerRef.current = null;
    }
  };

  const handleBlur = () => {
    setDismissed(true);
    setActive(-1);
    if (trimmedInput === "") {
      return;
    }
    if (pointerDownRef.current) {
      pendingBlurCommitRef.current = true;
      return;
    }
    // Defer via a 0 ms timer even when no pointer is down: on a touch tap,
    // pointerup fires before the synthetic mousedown/blur/mouseup/click burst,
    // so pointerDownRef is already false at blur. Running after the burst keeps
    // Save, Cancel and other controls from shifting before the tap's click.
    if (blurTimerRef.current !== null) {
      clearTimeout(blurTimerRef.current);
    }
    blurTimerRef.current = setTimeout(() => {
      blurTimerRef.current = null;
      commitPendingRef.current();
    }, 0);
  };

  return (
    <div ref={rootRef} className={cn("flex min-w-0 flex-col gap-1.5", className)}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <label htmlFor={id} className="font-semibold text-sm">
          {label}
          {mode === "text" ? (
            <>
              {" "}
              <span className="font-normal text-muted-foreground">
                (separated by spaces)
              </span>
            </>
          ) : null}
        </label>
        {/* biome-ignore lint/a11y/useSemanticElements: a small segmented switch, not a form fieldset */}
        <div
          role="group"
          aria-label="Tag field mode"
          className="inline-flex overflow-hidden rounded-md border border-control-border"
        >
          {MODES.map((one, i) => (
            <button
              key={one.id}
              type="button"
              aria-pressed={mode === one.id}
              onClick={() => switchMode(one.id)}
              className={cn(
                "min-h-10 px-2.5 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset md:h-6 md:min-h-0 md:px-2 md:text-xs",
                i > 0 && "border-control-border border-l",
                mode === one.id
                  ? "bg-primary font-semibold text-primary-foreground"
                  : "bg-card text-foreground hover:bg-muted",
              )}
            >
              {one.label}
            </button>
          ))}
        </div>
      </div>
      {mode === "text" ? (
        <CompletionInput
          id={id}
          mode="names"
          multiline
          value={value}
          onChange={(next) => {
            lastEmitted.current = next;
            onChange(next);
          }}
          placeholder={placeholder}
          inputClassName="rounded-md px-2.5 py-2 text-base md:text-xs"
        />
      ) : (
        <div className="relative min-w-0">
          {/* biome-ignore lint/a11y/noStaticElementInteractions lint/a11y/useKeyWithClickEvents: clicking empty space in the tag box focuses its input */}
          <div
            onClick={(event) => {
              if (
                event.target === event.currentTarget ||
                event.target === listRef.current
              ) {
                inputRef.current?.focus();
              }
            }}
            className="max-h-64 min-w-0 overflow-x-hidden overflow-y-auto rounded-md border border-control-border bg-card px-2 py-1.5 focus-within:ring-2 focus-within:ring-ring md:max-h-48"
          >
            <ul
              ref={listRef}
              aria-label="Selected tags"
              className="flex min-w-0 max-w-full flex-wrap items-center gap-1"
            >
              {committed.map((name, index) => {
                const color = colorOf(name);
                return (
                  <li
                    key={name}
                    data-color={color ?? undefined}
                    style={color ? { borderColor: color } : undefined}
                    className={cn(
                      "inline-flex min-w-0 max-w-full items-center gap-1 rounded-[5px] border bg-secondary pr-0 pl-2 text-secondary-foreground text-sm md:pl-1.5 md:text-xs",
                      !color && "border-border",
                    )}
                  >
                    {color ? (
                      <span
                        aria-hidden
                        className="size-2 shrink-0 rounded-full"
                        style={{ backgroundColor: color }}
                      />
                    ) : null}
                    <span className="min-w-0 wrap-anywhere py-1 font-mono md:py-0.5">
                      {name}
                    </span>
                    <button
                      type="button"
                      data-remove-tag={name}
                      aria-label={`Remove ${name}`}
                      onClick={() => removeAt(index, true)}
                      className="inline-flex h-10 w-8 shrink-0 cursor-pointer items-center justify-center rounded-r-[4px] text-muted-foreground hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring md:h-5 md:w-5"
                    >
                      <X className="size-3.5 md:size-3" aria-hidden />
                    </button>
                  </li>
                );
              })}
              <li role="none" className="min-w-20 flex-1">
                <input
                  ref={inputRef}
                  id={id}
                  type="text"
                  role="combobox"
                  aria-expanded={open}
                  aria-controls={listId}
                  aria-autocomplete="list"
                  aria-activedescendant={
                    open && active >= 0 ? `${listId}-${active}` : undefined
                  }
                  autoComplete="off"
                  spellCheck={false}
                  value={inputText}
                  onChange={(event) =>
                    handleInputChange(
                      event.target.value,
                      Boolean((event.nativeEvent as InputEvent).isComposing),
                    )
                  }
                  onPaste={handlePaste}
                  onKeyDown={handleKeyDown}
                  onFocus={handleFocus}
                  onBlur={handleBlur}
                  placeholder={committed.length === 0 ? placeholder : undefined}
                  className="h-10 w-full min-w-0 bg-transparent font-mono text-base text-foreground outline-none md:h-6 md:text-xs"
                />
              </li>
            </ul>
          </div>
          <CompletionListbox
            id={listId}
            suggestions={suggestions}
            active={active}
            onChoose={chooseSuggestion}
            onActiveChange={setActive}
          />
        </div>
      )}
      <p role="status" className="sr-only">
        {announcement}
      </p>
    </div>
  );
}

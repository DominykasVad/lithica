import { X } from "lucide-react";
import {
  type ClipboardEvent,
  type KeyboardEvent,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { FieldModeSwitch } from "@/tags/FieldModeSwitch";
import { useTagFieldMode } from "@/tags/TagField";
import { useBlurCommit } from "@/tags/useBlurCommit";
import { keyLine, keysIn, keysOfLines, splitKeys, withKeys } from "./keys";
import { sameList } from "./rawJson";

interface FieldProps {
  id: string;
  value: readonly string[];
  onChange(keys: string[]): void;
}

/** The keys as clouds; what is half-typed counts as a key, though it is none yet. */
function KeyClouds({ id, value, onChange, label }: FieldProps & { label: string }) {
  const [{ keys, typed, emitted }, setState] = useState({
    keys: value,
    typed: "",
    emitted: value,
  });
  if (!sameList(value, emitted)) {
    // changed from outside: "Discard changes"
    setState({ keys: value, typed: "", emitted: value });
  }
  const [announcement, setAnnouncement] = useState("");
  const list = useRef<HTMLUListElement>(null);
  const input = useRef<HTMLInputElement>(null);
  // the place of a removed cloud: the next one's button gets the focus
  const removed = useRef<number | null>(null);

  const emit = (next: readonly string[], rest: string) => {
    const all = withKeys(next, keysIn(rest));
    setState({ keys: next, typed: rest, emitted: all });
    if (!sameList(all, value)) {
      onChange(all);
    }
  };
  const add = (added: readonly string[], rest: string) => {
    const next = withKeys(keys, added);
    emit(next, rest);
    const count = next.length - keys.length;
    if (count > 0) {
      setAnnouncement(count === 1 ? `Added ${next.at(-1)}` : `Added ${count} keys`);
    }
  };
  const removeAt = (index: number) => {
    setAnnouncement(`Removed ${keys[index]}`);
    emit(
      keys.filter((_, i) => i !== index),
      typed,
    );
  };

  useLayoutEffect(() => {
    if (removed.current !== null) {
      const buttons = list.current?.querySelectorAll("button");
      (buttons?.[removed.current] ?? input.current)?.focus();
      removed.current = null;
    }
  });

  const { onFocus, onBlur } = useBlurCommit(() => {
    if (document.activeElement !== input.current && typed.trim()) {
      add(keysIn(typed), "");
    }
  });

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing) {
      return;
    }
    if (event.key === "Enter") {
      event.preventDefault();
      add(keysIn(typed), "");
    } else if (event.key === "Backspace" && typed === "" && keys.length > 0) {
      event.preventDefault();
      removeAt(keys.length - 1);
    }
  };
  const onPaste = (event: ClipboardEvent<HTMLInputElement>) => {
    const pasted = event.clipboardData.getData("text");
    if (!/[,\r\n]/.test(pasted)) {
      return;
    }
    event.preventDefault();
    const { selectionStart, selectionEnd } = event.currentTarget;
    add(
      keysIn(
        typed.slice(0, selectionStart ?? typed.length) +
          pasted +
          typed.slice(selectionEnd ?? typed.length),
      ),
      "",
    );
  };

  return (
    <>
      {/* biome-ignore lint/a11y/noStaticElementInteractions lint/a11y/useKeyWithClickEvents: clicking empty space in the box focuses its input */}
      <div
        onClick={(event) => {
          if (event.target === event.currentTarget || event.target === list.current) {
            input.current?.focus();
          }
        }}
        className="max-h-64 min-w-0 overflow-y-auto overflow-x-hidden rounded-md border border-control-border bg-card px-2 py-1.5 focus-within:ring-2 focus-within:ring-ring md:max-h-48"
      >
        <ul
          ref={list}
          aria-label={label}
          className="flex min-w-0 max-w-full flex-wrap items-center gap-1"
        >
          {keys.map((key, index) => (
            <li
              // biome-ignore lint/suspicious/noArrayIndexKey: keys may repeat
              key={index}
              className="inline-flex min-w-0 max-w-full items-center gap-1 rounded-[5px] border border-border bg-secondary pl-2 text-secondary-foreground text-sm md:pl-1.5 md:text-xs"
            >
              <span className="wrap-anywhere min-w-0 whitespace-pre-wrap py-1 font-mono md:py-0.5">
                {key}
              </span>
              <button
                type="button"
                aria-label={`Remove ${key}`}
                onClick={() => {
                  removed.current = index;
                  removeAt(index);
                }}
                className="inline-flex h-10 w-8 shrink-0 cursor-pointer items-center justify-center rounded-r-[4px] text-muted-foreground hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring md:h-5 md:w-5"
              >
                <X className="size-3.5 md:size-3" aria-hidden />
              </button>
            </li>
          ))}
          <li role="none" className="min-w-20 flex-1">
            <input
              ref={input}
              id={id}
              type="text"
              autoComplete="off"
              autoCapitalize="off"
              spellCheck={false}
              value={typed}
              onChange={(event) => {
                const { value: text } = event.target;
                if ((event.nativeEvent as InputEvent).isComposing) {
                  emit(keys, text);
                  return;
                }
                const { keys: ended, rest } = splitKeys(text);
                add(ended, rest);
              }}
              onPaste={onPaste}
              onKeyDown={onKeyDown}
              onFocus={onFocus}
              onBlur={() => onBlur(typed.trim() !== "")}
              className="h-10 w-full min-w-0 bg-transparent font-mono text-base text-foreground outline-none md:h-6 md:text-xs"
            />
          </li>
        </ul>
      </div>
      <p role="status" className="sr-only">
        {announcement}
      </p>
    </>
  );
}

const linesOf = (keys: readonly string[]) => keys.map(keyLine).join("\n");

/** The keys as text, one to a line: commas are part of them. */
function KeyLines({ id, value, onChange }: FieldProps) {
  // those it started with: a line that shows one of them is it, to the letter
  const [known, setKnown] = useState(value);
  const [{ text, emitted }, setState] = useState({
    text: linesOf(value),
    emitted: value,
  });
  if (!sameList(value, emitted)) {
    setKnown(value);
    setState({ text: linesOf(value), emitted: value });
  }
  return (
    <textarea
      id={id}
      value={text}
      onChange={(event) => {
        const keys = keysOfLines(event.target.value, known);
        setState({ text: event.target.value, emitted: keys });
        if (!sameList(keys, value)) {
          onChange(keys);
        }
      }}
      rows={Math.min(12, Math.max(3, text.split("\n").length + 1))}
      autoCapitalize="off"
      spellCheck={false}
      className="w-full min-w-0 resize-y rounded-md border border-control-border bg-card px-2.5 py-2 font-mono text-base text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring md:text-xs"
    />
  );
}

/**
 * The keys of an entry, edited as tags are: as clouds or as text, by the
 * same setting. They are not tags: capitals and spaces in them stay.
 */
export function KeysField({ label, ...field }: FieldProps & { label: string }) {
  const [mode, setMode] = useTagFieldMode();
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <label htmlFor={field.id} className="font-semibold text-sm">
          {label}
          {mode === "text" ? (
            <span className="font-normal text-muted-foreground"> (one per line)</span>
          ) : null}
        </label>
        <FieldModeSwitch
          mode={mode}
          onMode={setMode}
          label={`${label} field mode`}
          clouds="Keys"
        />
      </div>
      {mode === "text" ? (
        <KeyLines {...field} />
      ) : (
        <KeyClouds {...field} label={`Selected ${label.toLowerCase()}`} />
      )}
    </div>
  );
}

import { ChevronRight } from "lucide-react";
import { type ReactNode, useEffect, useId, useRef } from "react";
import { ApiErrorMessage } from "@/components/ApiErrorMessage";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { MAX_BOOKS } from "./cardBooks";
import { useMoveButtons } from "./EntryForm";
import { LorebookPicker } from "./LorebookPicker";
import { entriesText } from "./lorebook";
import type { useLinkedBooks } from "./useLinkedBooks";

const NOTE = "text-muted-foreground text-xs";
const BUTTON = {
  type: "button",
  variant: "outline",
  className: "h-10 border-control-border px-2.5 md:h-[26px] md:text-xs",
} as const;

function BookRow({
  name,
  entries,
  unseen,
  open,
  isFirst,
  isLast,
  focused,
  onFocused,
  onOpen,
  onMove,
  onSettings,
  onUnlink,
  children,
}: {
  name: string;
  entries: number | undefined;
  /** the user can't see it: it can only be moved and unlinked */
  unseen: boolean;
  open: boolean;
  isFirst: boolean;
  isLast: boolean;
  /** the focus is to go to its name */
  focused: boolean;
  onFocused(): void;
  onOpen(): void;
  onMove(by: -1 | 1): void;
  onSettings(): void;
  onUnlink(): void;
  /** the open book */
  children: ReactNode;
}) {
  const id = useId();
  const { up, down, move } = useMoveButtons(onMove);
  const button = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (focused) {
      button.current?.focus();
      onFocused();
    }
  }, [focused, onFocused]);
  const named = (
    <>
      <span id={id} className="wrap-anywhere min-w-0 font-medium">
        {name}
      </span>
      {entries === undefined ? null : (
        <span className="shrink-0 text-muted-foreground text-xs">
          {entriesText(entries)}
        </span>
      )}
    </>
  );
  return (
    <li className="border-border border-b">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 py-1">
        {unseen ? (
          <div className="flex min-h-10 min-w-0 flex-[1_1_100%] items-center px-1.5 text-muted-foreground md:min-h-[30px] md:flex-1">
            {named}
          </div>
        ) : (
          <button
            ref={button}
            type="button"
            aria-expanded={open}
            onClick={onOpen}
            className="flex min-h-10 min-w-0 flex-[1_1_100%] cursor-pointer scroll-mt-28 items-center gap-2 px-1.5 text-left hover:bg-muted/50 focus-visible:outline-2 focus-visible:outline-ring md:min-h-[30px] md:flex-1"
          >
            <ChevronRight
              aria-hidden
              className={cn(
                "size-3.5 shrink-0 text-muted-foreground",
                open && "rotate-90",
              )}
            />
            {named}
          </button>
        )}
        <div className="flex flex-wrap gap-1.5 px-1.5 md:px-0">
          <Button
            {...BUTTON}
            ref={up}
            aria-describedby={id}
            disabled={isFirst}
            onClick={() => move(-1)}
          >
            Move up
          </Button>
          <Button
            {...BUTTON}
            ref={down}
            aria-describedby={id}
            disabled={isLast}
            onClick={() => move(1)}
          >
            Move down
          </Button>
          {unseen ? null : (
            <Button {...BUTTON} aria-describedby={id} onClick={onSettings}>
              All settings…
            </Button>
          )}
          <Button {...BUTTON} aria-describedby={id} onClick={onUnlink}>
            Unlink
          </Button>
        </div>
      </div>
      {open ? (
        <section aria-labelledby={id} className="min-w-0 pt-1 pb-4 md:pl-5">
          {children}
        </section>
      ) : null}
    </li>
  );
}

/** The card's lorebooks in the order of their links; one at a time is open below its row. */
export function EditLorebooks({
  ids,
  linked,
  entryCount,
  open,
  onOpen,
  focused,
  onFocused,
  onMove,
  onSettings,
  onUnlink,
  onLink,
  children,
}: {
  ids: readonly number[];
  linked: ReturnType<typeof useLinkedBooks>;
  /** of a book edited here; undefined where the site's is right */
  entryCount(id: number): number | undefined;
  open: number | null;
  onOpen(id: number | null): void;
  /** the book whose name is to get the focus */
  focused: number | null;
  onFocused(): void;
  onMove(id: number, by: -1 | 1): void;
  /** to the lorebook editor */
  onSettings(id: number): void;
  onUnlink(id: number): void;
  onLink(id: number): void;
  /** the book that is open */
  children(id: number): ReactNode;
}) {
  return (
    <div className="flex min-w-0 flex-col gap-4">
      {linked.error ? <ApiErrorMessage error={linked.error} /> : null}
      {ids.length === 0 ? (
        <p className="text-muted-foreground">No lorebook linked.</p>
      ) : (
        <div className="flex min-w-0 flex-col gap-2">
          {ids.length > 1 ? (
            <p className={NOTE}>
              The first lorebook&rsquo;s settings count when the card is exported.
            </p>
          ) : null}
          <ol aria-label="Linked lorebooks" className="border-border border-t">
            {ids.map((id, index) => {
              const unseen = linked.isUnseen(id);
              return (
                <BookRow
                  key={id}
                  name={linked.name(id)}
                  entries={entryCount(id) ?? linked.entryCount(id)}
                  unseen={unseen}
                  open={!unseen && open === id}
                  isFirst={index === 0}
                  isLast={index === ids.length - 1}
                  focused={focused === id}
                  onFocused={onFocused}
                  onOpen={() => onOpen(open === id ? null : id)}
                  onMove={(by) => onMove(id, by)}
                  onSettings={() => onSettings(id)}
                  onUnlink={() => onUnlink(id)}
                >
                  {open === id ? children(id) : null}
                </BookRow>
              );
            })}
          </ol>
        </div>
      )}
      {ids.length >= MAX_BOOKS ? (
        <p className={NOTE}>A card can link at most {MAX_BOOKS} lorebooks.</p>
      ) : (
        <LorebookPicker linked={ids} onChoose={onLink} />
      )}
    </div>
  );
}

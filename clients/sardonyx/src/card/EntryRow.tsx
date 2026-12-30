import { ChevronDown, ChevronRight } from "lucide-react";
import { type ReactNode, useId } from "react";
import { cn } from "@/lib/utils";
import { CardText, CopyTextButton, useCurrentTextMode } from "@/text/CardText";
import {
  detailsOf,
  entryTitle,
  formatNumber,
  isDisabled,
  modeOf,
  type Numbered,
} from "./lorebook";

/** The start of an entry's line: its name and its keys, for a flex row that wraps below md. */
export function EntryLine({
  numbered,
  open,
  mark,
}: {
  numbered: Numbered;
  open: boolean;
  /** in the place of the arrow, where the line doesn't open */
  mark?: ReactNode;
}) {
  const Chevron = open ? ChevronDown : ChevronRight;
  const keys = numbered.entry.keys ?? [];
  return (
    <>
      <span className="flex min-w-0 max-w-full items-center gap-2 md:min-w-[140px] md:max-w-[260px] md:shrink-0">
        {mark ?? (
          <Chevron aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
        )}
        <span className="min-w-0 truncate font-semibold text-sm md:text-[13px]">
          {entryTitle(numbered)}
        </span>
      </span>
      {keys.length > 0 ? (
        <span
          data-slot="entry-row-keys"
          className={cn(
            "order-last flex min-w-0 basis-full flex-wrap items-center gap-1 pl-5 md:order-none md:basis-auto md:flex-1 md:flex-nowrap md:overflow-hidden md:pl-0",
            open && "md:hidden",
          )}
        >
          {keys.map((key, i) => (
            <span
              // biome-ignore lint/suspicious/noArrayIndexKey: keys may repeat
              key={i}
              className="max-w-full shrink-0 truncate rounded bg-secondary px-1.5 py-0 font-mono text-[11px] text-secondary-foreground leading-[18px]"
            >
              {key}
            </span>
          ))}
        </span>
      ) : null}
    </>
  );
}

/**
 * One lorebook entry: a compact line (~30 px from md up, >=44 px below) with
 * its name, keys (wrapping below md, clipped from md up), mode, size and
 * "disabled" only when disabled. Opening shows all keys, content and details;
 * from md up the line then leaves the keys out, as they are in full below it.
 */
export function EntryRow({
  numbered,
  open,
  onToggle,
  className,
}: {
  numbered: Numbered;
  open: boolean;
  onToggle(): void;
  className?: string;
}) {
  const { entry } = numbered;
  const id = useId();
  const mode = useCurrentTextMode();
  const disabled = isDisabled(entry);
  const details = detailsOf(entry);
  const keys = entry.keys ?? [];

  return (
    <div
      data-entry={numbered.index}
      className={cn("border-border border-t", className)}
    >
      <button
        type="button"
        aria-expanded={open}
        aria-controls={id}
        onClick={onToggle}
        className="flex min-h-11 w-full cursor-pointer flex-wrap items-center gap-x-2 gap-y-1 px-1.5 py-1.5 text-left hover:bg-muted/50 focus-visible:outline-2 focus-visible:outline-ring md:min-h-[30px] md:flex-nowrap md:py-1"
      >
        <EntryLine numbered={numbered} open={open} />
        <span className="ml-auto flex shrink-0 items-center gap-3 text-muted-foreground text-xs tabular-nums">
          {disabled ? <span className="font-medium text-warn">disabled</span> : null}
          <span>{modeOf(entry)}</span>
          <span className="min-w-[68px] text-right">
            {formatNumber(entry.content?.length ?? 0)} chars
          </span>
        </span>
      </button>
      {open ? (
        <div id={id} className="flex flex-col gap-2 px-2 pt-0.5 pb-2.5 sm:pl-6">
          {keys.length > 0 ? (
            <div
              data-slot="entry-all-keys"
              className="hidden flex-wrap items-center gap-1 md:flex"
            >
              {keys.map((key, i) => (
                <span
                  // biome-ignore lint/suspicious/noArrayIndexKey: keys may repeat
                  key={i}
                  className="max-w-full break-all rounded bg-secondary px-1.5 py-0 font-mono text-[11px] text-secondary-foreground leading-[18px]"
                >
                  {key}
                </span>
              ))}
            </div>
          ) : null}
          {entry.content ? (
            <>
              {mode === "source" ? (
                <div className="flex justify-end">
                  <CopyTextButton
                    text={entry.content}
                    label={`Copy ${entryTitle(numbered)}`}
                  />
                </div>
              ) : null}
              <CardText
                text={entry.content}
                className="text-base leading-relaxed md:text-sm md:leading-relaxed"
              />
            </>
          ) : (
            <p className="text-muted-foreground">No content.</p>
          )}
          {details.length ? (
            <dl className="flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-muted-foreground">
              {details.map(([label, value]) => (
                <div key={label} className="flex gap-1">
                  <dt>{label}:</dt>
                  <dd className="break-all">{value}</dd>
                </div>
              ))}
            </dl>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

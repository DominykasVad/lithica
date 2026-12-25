import { type ReactNode, useId } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { CompletionInput } from "@/search/CompletionInput";

/**
 * The query text, in the engine's syntax, with tags completed for the
 * token being typed.
 */
export function SearchBox({
  value,
  onChange,
  onSubmit,
  dense = false,
  children,
}: {
  value: string;
  onChange(next: string): void;
  onSubmit(): void;
  dense?: boolean;
  /** more buttons, after Search */
  children?: ReactNode;
}) {
  const id = useId();
  return (
    // biome-ignore lint/a11y/useSemanticElements: a form, so that Enter searches; role says it is the search
    <form
      role="search"
      className={cn("flex flex-wrap items-center", dense ? "gap-1.5" : "gap-2.5")}
      onSubmit={(event) => {
        event.preventDefault();
        onSubmit();
      }}
    >
      <label htmlFor={`${id}-query`} className="sr-only">
        Search query
      </label>
      <CompletionInput
        id={`${id}-query`}
        value={value}
        onChange={onChange}
        placeholder={dense ? "tags, -tags, sort:…" : undefined}
        className={dense ? "flex-[1_1_260px]" : "flex-[1_1_420px]"}
        inputClassName={
          dense ? "h-10 rounded-md px-2.5 text-base md:h-7 md:text-xs" : undefined
        }
      />
      <Button
        type="submit"
        className={
          dense
            ? "h-10 rounded-md px-4 text-sm md:h-7 md:px-3.5 md:text-xs"
            : "h-12 rounded-xl px-5"
        }
      >
        Search
      </Button>
      {children}
    </form>
  );
}

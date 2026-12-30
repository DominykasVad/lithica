import type { TagFieldMode } from "@/app/settings";
import { cn } from "@/lib/utils";

/** Clouds or text: how a field of tags, or of keys, is edited. */
export function FieldModeSwitch({
  mode,
  onMode,
  label,
  clouds,
}: {
  mode: TagFieldMode;
  onMode(mode: TagFieldMode): void;
  label: string;
  /** what the clouds are called */
  clouds: string;
}) {
  const modes = [
    { id: "clouds", label: clouds },
    { id: "text", label: "Text" },
  ] as const;
  return (
    // biome-ignore lint/a11y/useSemanticElements: a small segmented switch, not a form fieldset
    <div
      role="group"
      aria-label={label}
      className="inline-flex overflow-hidden rounded-md border border-control-border"
    >
      {modes.map((one, i) => (
        <button
          key={one.id}
          type="button"
          aria-pressed={mode === one.id}
          onClick={() => onMode(one.id)}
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
  );
}

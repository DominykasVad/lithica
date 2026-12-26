import { useId } from "react";
import { useShowNsfw } from "@/app/nsfw";
import { Switch } from "@/components/ui/switch";
import { cn } from "@/lib/utils";

/**
 * "Show NSFW" above a list: the same setting as in the header's Display menu.
 * The label is part of the touch target, 40 px high below `md`.
 */
export function ShowNsfwSwitch({ className }: { className?: string }) {
  const id = useId();
  const [showNsfw, setShowNsfw] = useShowNsfw();
  return (
    <label
      htmlFor={id}
      className={cn(
        "h-10 shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap text-sm md:h-7 md:text-xs",
        className,
      )}
    >
      <Switch
        id={id}
        checked={showNsfw}
        onCheckedChange={setShowNsfw}
        className="data-[state=unchecked]:border-control-border"
      />
      Show NSFW
    </label>
  );
}

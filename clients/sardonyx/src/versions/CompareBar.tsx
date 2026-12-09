import { ArrowLeftRight } from "lucide-react";
import { Button } from "@/components/ui/button";

/**
 * Bar above a card or lorebook comparison:
 * "Comparing version a with version b", Swap, and "Back to current".
 */
export function CompareBar({
  left,
  right,
  onSwap,
  onBack,
}: {
  left: number;
  right: number;
  onSwap(): void;
  onBack(): void;
}) {
  return (
    <section
      aria-label={`Comparing version ${left} with version ${right}`}
      className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-card px-4 py-3"
    >
      <p className="font-medium text-sm">
        Comparing version {left} with version {right}
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" size="sm" variant="outline" onClick={onSwap}>
          <ArrowLeftRight className="size-3.5" aria-hidden />
          Swap
        </Button>
        <Button type="button" size="sm" variant="outline" onClick={onBack}>
          Back to current
        </Button>
      </div>
    </section>
  );
}

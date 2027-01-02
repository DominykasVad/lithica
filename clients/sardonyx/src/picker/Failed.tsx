import { ApiErrorMessage } from "@/components/ApiErrorMessage";
import { Button } from "@/components/ui/button";

/** What went wrong, and the way to ask again, where that may help. */
export function Failed({
  error,
  busy = false,
  onRetry,
}: {
  error: unknown;
  busy?: boolean;
  onRetry?(): void;
}) {
  return (
    <div className="flex flex-col items-start gap-2">
      <ApiErrorMessage error={error} />
      {onRetry ? (
        <Button
          type="button"
          variant="outline"
          className="h-10 md:h-8"
          aria-disabled={busy || undefined}
          onClick={() => busy || onRetry()}
        >
          Try again
        </Button>
      ) : null}
    </div>
  );
}

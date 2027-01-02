/** How far a file on its way is. */
export function UploadProgress({
  name,
  step,
  sent,
}: {
  /** the file's */
  name: string;
  /** "waiting", "creating", or else it is being sent */
  step: string;
  /** share of the file sent, 0 to 1 */
  sent: number;
}) {
  const label =
    step === "waiting"
      ? "Waiting"
      : step === "creating"
        ? "Making the post…"
        : `Sending, ${Math.round(sent * 100)}%`;
  return (
    <div className="flex min-w-40 flex-1 flex-col gap-1">
      <div
        role="progressbar"
        aria-label={`${name}: ${label}`}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(sent * 100)}
        className="h-2 overflow-hidden rounded-full bg-muted"
      >
        <div
          className="h-full rounded-full bg-primary transition-[width]"
          style={{ width: `${step === "creating" ? 100 : sent * 100}%` }}
        />
      </div>
      <span className="text-muted-foreground text-xs">{label}</span>
    </div>
  );
}

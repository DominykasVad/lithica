import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import type { CardAvatar, DocumentVersion } from "@/post/queries";
import { formatVersionDate } from "./VersionList";

const SITE = new URL(import.meta.env.BASE_URL, document.baseURI);
const siteUrl = (url: string) => new URL(url, SITE).href;

/**
 * Banner shown above the viewer when inspecting a specific version:
 * "Version n · date · user · note", optional changed avatar thumbnail,
 * "Back to current", "Compare with current", and optional Restore control.
 */
export function VersionBar({
  version,
  currentNumber,
  avatar,
  currentAvatarId,
  onBack,
  onCompareWithCurrent,
  restore,
}: {
  version: DocumentVersion;
  currentNumber: number | undefined;
  avatar?: CardAvatar | null;
  currentAvatarId?: number | null;
  onBack(): void;
  onCompareWithCurrent?(): void;
  restore?: ReactNode;
}) {
  const number = version.number ?? 0;
  const date = formatVersionDate(version.creationTime);
  const user = version.user?.name ?? "Anonymous";
  const note = version.note?.trim() || null;
  const parts = [`Version ${number}`, date, user, note].filter(Boolean);
  const showAvatar = avatar?.thumbnailUrl && avatar.id !== currentAvatarId;
  const isCurrent = currentNumber !== undefined && number === currentNumber;

  return (
    <section
      aria-label={`Viewing version ${number}`}
      className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-card px-4 py-3"
    >
      <div className="flex min-w-0 items-center gap-3">
        {showAvatar && avatar?.thumbnailUrl ? (
          <img
            src={siteUrl(avatar.thumbnailUrl)}
            alt={`Avatar of version ${number}`}
            className="size-10 shrink-0 rounded-lg border object-cover"
          />
        ) : null}
        <p className="min-w-0 break-words text-sm font-medium">{parts.join(" · ")}</p>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" size="sm" variant="outline" onClick={onBack}>
          Back to current
        </Button>
        {!isCurrent && onCompareWithCurrent ? (
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={onCompareWithCurrent}
          >
            Compare with current
          </Button>
        ) : null}
        {restore}
      </div>
    </section>
  );
}

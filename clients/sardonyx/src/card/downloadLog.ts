/**
 * The words for the site's log of a picture's download, all of them here.
 * One this version doesn't know is shown as it came. An address that isn't
 * known and one that isn't public look alike on purpose: the log must not
 * tell what is in the site's own network.
 */
import type { DownloadAttempt, DownloadStep } from "@/post/queries";
import { formatVersionDate } from "@/versions/VersionList";
import { failureReason } from "./imageLinks";

const STEPS = new Map([
  ["address", "Address"],
  ["connection", "Connection"],
  ["response", "Answer"],
  ["download", "Download"],
  ["content", "File type"],
  ["saving", "Saving"],
]);

const RESULTS = new Map([
  ["ok", "OK"],
  ["not-allowed", "No usable address"],
  ["no-answer", "No answer"],
  ["timed-out", "Timed out"],
  ["http-error", "HTTP error"],
  ["too-many-redirects", "Too many redirects"],
  ["too-large", "Too large"],
  ["not-media", "Not a picture or video"],
  ["unavailable", "Unavailable"],
  ["failed", "Failed"],
]);

const DOWNLOADERS = new Map([
  ["direct", "Direct"],
  ["reused", "Reused from another card"],
]);

export const NO_USABLE_ADDRESS =
  "The name isn\u2019t known, or it isn\u2019t a public address.";
export const NO_LOG = "No log from before this version.";

const word = (words: ReadonlyMap<string, string>, name: string | undefined) =>
  words.get(name ?? "") ?? name ?? "";

export const stepName = (step: DownloadStep): string => word(STEPS, step.name);

export const stepResult = (step: DownloadStep): string =>
  step.result === "http-error" && step.httpStatus != null
    ? `HTTP ${step.httpStatus}`
    : word(RESULTS, step.result);

/** More on a result, where its words are not enough. */
export const stepNote = (step: DownloadStep): string | null =>
  step.result === "not-allowed" ? NO_USABLE_ADDRESS : null;

/** When the step ended, since the attempt began; empty when it isn't said. */
export function stepTime({ milliseconds }: DownloadStep): string {
  if (milliseconds == null) {
    return "";
  }
  return milliseconds < 1000
    ? `${milliseconds} ms`
    : `${(milliseconds / 1000).toFixed(1)} s`;
}

/** When the attempt was made, and how the picture was got. */
export const attemptTitle = (attempt: DownloadAttempt): string =>
  [formatVersionDate(attempt.time), word(DOWNLOADERS, attempt.downloader)]
    .filter(Boolean)
    .join(" · ");

/** What is said of an attempt without steps. */
export const attemptReason = (attempt: DownloadAttempt): string =>
  sentence(failureReason(attempt.reason)) || "No steps recorded.";

/** A rough reason as a sentence of its own. */
export function sentence(reason: string | null): string {
  return reason ? `${reason[0]?.toUpperCase()}${reason.slice(1)}.` : "";
}

/** The log as plain text, to be sent to somebody. */
export function logText(
  url: string,
  attempts: readonly DownloadAttempt[],
  reason: string | null,
): string {
  const lines = attempts.flatMap((attempt) => [
    "",
    attemptTitle(attempt),
    ...(attempt.steps?.length
      ? attempt.steps.map((step) => {
          const time = stepTime(step);
          const note = stepNote(step);
          return `  ${stepName(step)}: ${stepResult(step)}${time && ` (${time})`}${note ? `. ${note}` : ""}`;
        })
      : [`  ${attemptReason(attempt)}`]),
  ]);
  return [
    url,
    ...(attempts.length > 0
      ? lines
      : ["", ...[sentence(reason), NO_LOG].filter(Boolean)]),
  ].join("\n");
}

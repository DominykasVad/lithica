/**
 * The pictures a card's texts link to: what is said of each, where in the
 * card it is, and what can be done with them. The same for the saved card
 * and for the editor's draft.
 */
import type { ArchivedLink, Card, ImageReference } from "@/post/queries";
import { greetingName, groupGreetingName } from "./greetings";

/** Downloading a card's pictures takes both. */
export const ARCHIVE_IMAGES_PRIVILEGES = [
  "posts:edit:typedRelations",
  "uploads:create",
] as const;

/** The most addresses one request may name. */
const MAX_ADDRESSES = 500;

/** A text of the card, by the name it has on the page. */
export interface NamedText {
  name: string;
  text: string;
}

/** The names of a card's texts besides the greetings. */
export const TEXT_NAMES = {
  creator_notes: "Creator notes",
  name: "Name",
  nickname: "Nickname",
  creator: "Creator",
  character_version: "Character version",
  description: "Description",
  personality: "Personality",
  scenario: "Scenario",
  mes_example: "Example messages",
  system_prompt: "System prompt",
  post_history_instructions: "Post-history instructions",
} as const;

export const NOTE_NAME = "Character\u2019s Note";

/** The texts of a saved card that can name pictures. */
export function textsOf(card: Card): NamedText[] {
  const texts: [string, string | null | undefined][] = [
    [TEXT_NAMES.creator_notes, card.creatorNotes],
    [TEXT_NAMES.name, card.name],
    [TEXT_NAMES.nickname, card.nickname],
    [TEXT_NAMES.creator, card.creator],
    [TEXT_NAMES.character_version, card.characterVersion],
    [TEXT_NAMES.description, card.description],
    [TEXT_NAMES.personality, card.personality],
    [TEXT_NAMES.scenario, card.scenario],
    [greetingName(0), card.firstMessage],
    ...(card.alternateGreetings ?? []).map((text, i): [string, string] => [
      greetingName(i + 1),
      text,
    ]),
    ...(card.groupOnlyGreetings ?? []).map((text, i): [string, string] => [
      groupGreetingName(i),
      text,
    ]),
    [TEXT_NAMES.mes_example, card.exampleMessages],
    [TEXT_NAMES.system_prompt, card.systemPrompt],
    [TEXT_NAMES.post_history_instructions, card.postHistoryInstructions],
    [NOTE_NAME, card.characterNote?.prompt],
  ];
  return texts.flatMap(([name, text]) => (text ? [{ name, text }] : []));
}

/** The names of the texts an address is in, as written or with `&amp;`. */
export function textsWithAddress(texts: readonly NamedText[], url: string): string[] {
  const escaped = url.replaceAll("&", "&amp;");
  return texts
    .filter(({ text }) => text.includes(url) || text.includes(escaped))
    .map(({ name }) => name);
}

/** The names of the texts that name this post, and not one whose number starts so. */
export function textsWithPost(texts: readonly NamedText[], id: number): string[] {
  const reference = new RegExp(`lithica:post/${id}(?![0-9])`);
  return texts.filter(({ text }) => reference.test(text)).map(({ name }) => name);
}

/** Truncate a long URL in the middle so both host and filename stay readable. */
export function truncateMiddle(value: string, maxLength = 72): string {
  if (value.length <= maxLength) {
    return value;
  }
  const available = maxLength - 1;
  const start = Math.ceil(available * 0.55);
  const end = available - start;
  return `${value.slice(0, start)}…${value.slice(value.length - end)}`;
}

const FAILURE_REASONS: Record<string, string> = {
  failed: "could not be downloaded",
  "too-large": "too large",
  "not-media": "not a picture or video",
  unavailable: "unavailable",
};

/** Why a download failed, roughly; null when the server doesn't say. */
export function failureReason(reason: string | null | undefined): string | null {
  return reason ? (FAILURE_REASONS[reason] ?? null) : null;
}

const addresses = (links: readonly ArchivedLink[]): string[] =>
  links.flatMap(({ url }) => (url ? [url] : [])).slice(0, MAX_ADDRESSES);

/** The links a swap would replace: downloaded, and the viewer can see the post. */
export const swappable = (links: readonly ArchivedLink[]): ArchivedLink[] =>
  links.filter((link) => link.status === "archived" && link.post != null);

/** One of the buttons above the list, with the addresses it downloads. */
export interface Offer {
  label: string;
  urls: string[];
}

export interface Offers {
  /** swaps, and first downloads what is missing if that may be done */
  swap: Offer | null;
  downloadOnly: Offer | null;
  retry: Offer | null;
}

/** What can be done with these links, by who may do it. */
export function offersFor(
  links: readonly ArchivedLink[],
  { canDownload, canSwap }: { canDownload: boolean; canSwap: boolean },
): Offers {
  const missing = canDownload
    ? addresses(links.filter((link) => link.status === "new"))
    : [];
  const failed = canDownload
    ? addresses(links.filter((link) => link.status === "failed"))
    : [];
  const ready = swappable(links).length;
  return {
    swap:
      canSwap && missing.length + ready > 0
        ? {
            label:
              missing.length > 0
                ? `Download and swap (${missing.length + ready})`
                : `Swap links (${ready})`,
            urls: missing,
          }
        : null,
    downloadOnly:
      missing.length > 0
        ? { label: `Download only (${missing.length})`, urls: missing }
        : null,
    retry:
      failed.length > 0
        ? { label: `Try failed ones again (${failed.length})`, urls: failed }
        : null,
  };
}

/** Of the addresses asked for, those still linked that are not downloaded. */
export function failedOf(
  urls: readonly string[],
  links: readonly ArchivedLink[],
): number {
  const asked = new Set(urls);
  return links.filter(
    (link) => link.url && asked.has(link.url) && link.status !== "archived",
  ).length;
}

const sentences = (...parts: (string | false)[]) => parts.filter(Boolean).join(" ");
const notDownloaded = (failed: number) =>
  failed > 0 && `${failed} could not be downloaded.`;

/** What came of a swap. */
export function swapOutcome(swapped: number, failed: number): string {
  return sentences(
    swapped === 0
      ? "No links were swapped."
      : `Swapped ${swapped} ${swapped === 1 ? "link" : "links"}.`,
    notDownloaded(failed),
  );
}

/** What came of a download alone. */
export function downloadOutcome(
  urls: readonly string[],
  links: readonly ArchivedLink[],
): string {
  const failed = failedOf(urls, links);
  const done = urls.length - failed;
  return sentences(
    done > 0 && `Downloaded ${done} ${done === 1 ? "picture" : "pictures"}.`,
    notDownloaded(failed),
  );
}

/** The rows of the list. */
export const rowCount = (
  links: readonly ArchivedLink[],
  references: readonly ImageReference[],
): number => links.length + references.length;

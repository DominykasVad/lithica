/**
 * What has to be known before the choice of tags is offered: the cards among
 * the files, read in the browser, and which of their tags the site has.
 */
import { api } from "@/api/client";
import { unwrap } from "@/api/errors";
import { readCard, tagName } from "./cardTags";
import type { TagLookupResult } from "./tagChoice";

/** Cards read at the same time. */
const READ_AT_ONCE = 4;
/** The most names one lookup takes, and the longest. */
export const MAX_LOOKUP_NAMES = 5000;
const MAX_LOOKUP_NAME = 1000;

export interface AskedCard {
  id: number;
  file: File;
  /** the character's name, or the file's where the card gives none */
  name: string;
  creator: string;
  /** its own tags, but the one its creator is added as in any case */
  tags: string[];
  nsfw: boolean;
}

/** `work` on every item, at most `limit` at a time. */
export async function inTurn<T>(
  items: readonly T[],
  limit: number,
  work: (item: T) => Promise<void>,
): Promise<void> {
  const left = items[Symbol.iterator]();
  await Promise.all(
    Array.from({ length: limit }, async () => {
      for (const item of left) {
        await work(item);
      }
    }),
  );
}

/** The cards with tags among the files, and the names of files not read here. */
export async function readCards(
  files: readonly { id: number; file: File; nsfw: boolean }[],
): Promise<{ cards: AskedCard[]; unreadable: string[] }> {
  const read = new Map<number, AskedCard | "unreadable">();
  await inTurn(files, READ_AT_ONCE, async ({ id, file, nsfw }) => {
    const reading = await readCard(file);
    if (reading.kind === "unreadable") {
      read.set(id, "unreadable");
    } else if (reading.kind === "card") {
      const { name, creator, tags, creatorTag } = reading.card;
      const own = tags.filter((tag) => tag !== creatorTag);
      if (own.length) {
        read.set(id, { id, file, name: name || file.name, creator, tags: own, nsfw });
      }
    }
  });
  // in the order of the list, whichever was read first
  const cards: AskedCard[] = [];
  const unreadable: string[] = [];
  for (const { id, file } of files) {
    const one = read.get(id);
    if (one === "unreadable") {
      unreadable.push(file.name);
    } else if (one) {
      cards.push(one);
    }
  }
  return { cards, unreadable };
}

/** Which of these tags the site has: one request, more only above its limit. */
export async function lookUpTags(
  names: readonly string[],
  signal: AbortSignal,
): Promise<TagLookupResult[]> {
  const asked = [...new Set(names.map(tagName))].filter(
    // no tag is as long, and the site would refuse the whole request
    (name) => name && name.length <= MAX_LOOKUP_NAME,
  );
  const results: TagLookupResult[] = [];
  for (let at = 0; at < asked.length; at += MAX_LOOKUP_NAMES) {
    const answer = await unwrap(
      api.POST("/modules/cards/tag-lookup", {
        body: { names: asked.slice(at, at + MAX_LOOKUP_NAMES) },
        signal,
      }),
    );
    results.push(...(answer.results ?? []));
  }
  return results;
}

/**
 * Which of the cards' tags go on which card: the choice made before cards
 * are uploaded, without any of its looks. A choice is a value; every change
 * makes a new one.
 *
 * What is left out is kept per card. "All cards together" is the same
 * change made to every card that has the tag; "one by one" makes it to one
 * card, and to those after it that were not looked at yet.
 */
import type { components } from "@/api/schema";
import { tagName } from "./cardTags";

/** One result of the tag lookup (POST /modules/cards/tag-lookup). */
export type TagLookupResult = components["schemas"]["TagLookupResult"];

export interface ChoiceTag {
  /** the tag's identity in this choice */
  key: string;
  /** as the site shows it, or would write it */
  name: string;
  /** all its names, lower case: a search finds it by any */
  names: string[];
  /** the name the site is told to leave out */
  skip: string;
  /** how many posts have it; null: the site does not have the tag */
  usages: number | null;
  category?: string;
  /** why it cannot be left out: the site keeps it, or it was typed for all files */
  fixed: "site" | "typed" | null;
  /** it makes a post NSFW */
  nsfw: boolean;
  /** how many cards have it */
  cards: number;
}

export interface ChoiceCard {
  id: number;
  /** the keys of its own tags */
  tags: readonly string[];
}

export interface Choice {
  tags: ReadonlyMap<string, ChoiceTag>;
  /** the cards with something to choose */
  cards: readonly ChoiceCard[];
  /** the keys left out, by card */
  out: ReadonlyMap<number, ReadonlySet<string>>;
  mode: "together" | "single";
  /** the card shown one by one, by its place in `cards` */
  at: number;
  /** the cards looked at one by one */
  seen: ReadonlySet<number>;
}

/**
 * The choice to start with: tags the site has on the cards, others left
 * out. `typed` are the names that go on every file whatever is chosen. Null
 * where there is nothing to choose.
 */
export function makeChoice(
  files: readonly { id: number; tags: readonly string[] }[],
  results: readonly TagLookupResult[],
  typed: readonly string[] = [],
): Choice | null {
  const tags = new Map<string, ChoiceTag>();
  const keys = new Map<string, string>();
  for (const { name = "", sources = [], tag, fixed } of results) {
    const names = tag?.names ?? [];
    const key = tag ? `tag ${(names[0] ?? name).toLowerCase()}` : `new ${name}`;
    for (const source of sources) {
      keys.set(source, key);
    }
    const known = tags.get(key);
    tags.set(key, {
      key,
      name: names[0] ?? name,
      names: [
        ...new Set([
          ...(known?.names ?? []),
          name,
          ...names.map((one) => one.toLowerCase()),
        ]),
      ],
      skip: name,
      usages: tag ? (tag.usages ?? 0) : null,
      category: tag?.category,
      fixed: fixed ? "site" : null,
      nsfw: fixed === true,
      cards: 0,
    });
  }
  // the lookup was asked for the typed names as tag names
  for (const name of typed) {
    const tag = tags.get(keys.get(tagName(name)) ?? "");
    if (tag) {
      tag.fixed = "typed";
      if (tag.usages === null) {
        tag.name = name;
      }
    }
  }
  const cards = files
    .map(({ id, tags: names }) => ({
      id,
      // two names of one tag are one; a name the site takes for none is gone
      tags: [...new Set(names.flatMap((name) => keys.get(name) ?? []))],
    }))
    .filter((card) => card.tags.some((key) => !tags.get(key)?.fixed));
  if (!cards.length) {
    return null;
  }
  for (const key of cards.flatMap((card) => card.tags)) {
    const tag = tags.get(key);
    if (tag) {
      tag.cards++;
    }
  }
  for (const [key, tag] of tags) {
    if (tag.fixed === "typed") {
      tag.cards = cards.length;
    } else if (!tag.cards) {
      // only on a card with nothing to choose
      tags.delete(key);
    }
  }
  const isOut = (key: string) => {
    const tag = tags.get(key);
    return tag !== undefined && tag.usages === null && !tag.fixed;
  };
  return {
    tags,
    cards,
    out: new Map(cards.map((card) => [card.id, new Set(card.tags.filter(isOut))])),
    mode: "together",
    at: 0,
    seen: new Set(),
  };
}

/** Existing tags first, by use; then new ones, by cards; then by name. */
function inOrder(a: ChoiceTag, b: ChoiceTag): number {
  return (
    Number(a.usages === null) - Number(b.usages === null) ||
    (b.usages ?? 0) - (a.usages ?? 0) ||
    (a.usages === null ? b.cards - a.cards : 0) ||
    (a.name < b.name ? -1 : a.name > b.name ? 1 : 0)
  );
}

/** The two fields as they stand: for all cards, or for the card shown. */
export function fieldsOf(choice: Choice): { on: ChoiceTag[]; out: ChoiceTag[] } {
  const cards =
    choice.mode === "together"
      ? choice.cards
      : choice.cards.slice(choice.at).slice(0, 1);
  const left = new Set(cards.flatMap((card) => [...(choice.out.get(card.id) ?? [])]));
  const own = new Set(cards.flatMap((card) => card.tags));
  const listed = [...choice.tags.values()]
    .filter((tag) => own.has(tag.key) || tag.fixed === "typed")
    .sort(inOrder);
  return {
    on: listed.filter((tag) => !left.has(tag.key)),
    out: listed.filter((tag) => left.has(tag.key)),
  };
}

/** The tags with a name that holds this text, where a space counts as `_`. */
export function matching(tags: readonly ChoiceTag[], text: string): ChoiceTag[] {
  const wanted = tagName(text);
  return tags.filter((tag) => tag.names.some((name) => name.includes(wanted)));
}

/** Tags put on, or left out: of all cards that have them, or from the card shown on. */
export function move(choice: Choice, keys: readonly string[], on: boolean): Choice {
  const movable = keys.filter((key) => choice.tags.get(key)?.fixed === null);
  const out = new Map(choice.out);
  choice.cards.forEach((card, i) => {
    const reached =
      choice.mode === "together" ||
      i === choice.at ||
      (i > choice.at && !choice.seen.has(card.id));
    if (!reached) {
      return;
    }
    const left = new Set(out.get(card.id));
    for (const key of movable) {
      if (on) {
        left.delete(key);
      } else if (card.tags.includes(key)) {
        left.add(key);
      }
    }
    out.set(card.id, left);
  });
  return { ...choice, out };
}

/** Show one card, by its place; it counts as looked at. */
export function showCard(choice: Choice, at: number): Choice {
  const card = choice.cards[at];
  if (!card) {
    return choice;
  }
  // coming from all cards together, none was looked at
  const seen = new Set(choice.mode === "single" ? choice.seen : []);
  return { ...choice, mode: "single", at, seen: seen.add(card.id) };
}

/** All cards together: each tag as the first card that has it says. */
export function showTogether(choice: Choice): Choice {
  if (choice.mode === "together") {
    return choice;
  }
  const first = new Map<string, boolean>();
  for (const card of choice.cards) {
    for (const key of card.tags) {
      if (!first.has(key)) {
        first.set(key, choice.out.get(card.id)?.has(key) ?? false);
      }
    }
  }
  return {
    ...choice,
    mode: "together",
    at: 0,
    seen: new Set(),
    out: new Map(
      choice.cards.map((card) => [
        card.id,
        new Set(card.tags.filter((key) => first.get(key))),
      ]),
    ),
  };
}

/** Whether the card's post will be NSFW, whatever is chosen. */
export function isNsfw(choice: Choice, card: ChoiceCard): boolean {
  return [...choice.tags.values()].some(
    (tag) => tag.nsfw && (tag.fixed === "typed" || card.tags.includes(tag.key)),
  );
}

/** What each card is sent with as `skipAutoTags`, by card. */
export function skipped(choice: Choice): Map<number, string[]> {
  return new Map(
    choice.cards.map((card) => [
      card.id,
      [...(choice.out.get(card.id) ?? [])].flatMap(
        (key) => choice.tags.get(key)?.skip ?? [],
      ),
    ]),
  );
}

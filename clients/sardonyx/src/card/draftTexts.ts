/** The texts of the editor's draft that can name pictures, and swapping their links. */
import { type CardDraft, type Greeting, TEXT_FIELDS, type TextField } from "./editing";
import { greetingName, groupGreetingName } from "./greetings";
import { type NamedText, NOTE_NAME, TEXT_NAMES } from "./imageLinks";

export interface DraftText extends NamedText {
  /** tells the texts apart while greetings are moved */
  key: string;
}

/** Every text of the draft that isn't empty, by the name it has on the page. */
export function draftTexts(draft: CardDraft): DraftText[] {
  const greetings = (list: readonly Greeting[], nameOf: (place: number) => string) =>
    list.map(({ key, text }, i) => ({ key: `greeting-${key}`, name: nameOf(i), text }));
  return [
    ...TEXT_FIELDS.map((field) => ({
      key: field,
      name: TEXT_NAMES[field],
      text: draft.texts[field],
    })),
    ...greetings(draft.greetings, greetingName),
    ...greetings(draft.groupGreetings, groupGreetingName),
    { key: "note", name: NOTE_NAME, text: draft.note.prompt },
  ].filter((one) => one.text !== "");
}

export const sameTexts = (
  left: readonly DraftText[] | null,
  right: readonly DraftText[],
): boolean =>
  left?.length === right.length &&
  left.every((one, i) => one.key === right[i]?.key && one.text === right[i]?.text);

/** A text as it was sent, and with its links swapped. */
export interface Swap {
  from: string;
  to: string;
}

const referencesIn = (text: string) => text.split("lithica:post/").length - 1;

/** The texts in which links were swapped, by key, and how many links. */
export function swapsIn(
  sent: readonly DraftText[],
  answered: readonly string[],
): Map<string, Swap & { links: number }> {
  const swaps = new Map<string, Swap & { links: number }>();
  sent.forEach(({ key, text }, i) => {
    const to = answered[i] ?? text;
    const links = referencesIn(to) - referencesIn(text);
    if (links > 0) {
      swaps.set(key, { from: text, to, links });
    }
  });
  return swaps;
}

/** The draft with these swaps, but for texts that were changed since they were sent. */
export function withSwaps(
  draft: CardDraft,
  swaps: ReadonlyMap<string, Swap>,
): Partial<CardDraft> {
  const swapped = (key: string, text: string) => {
    const swap = swaps.get(key);
    return swap?.from === text ? swap.to : text;
  };
  const greetings = (list: readonly Greeting[]) =>
    list.map((one) => ({ ...one, text: swapped(`greeting-${one.key}`, one.text) }));
  return {
    texts: Object.fromEntries(
      TEXT_FIELDS.map((field) => [field, swapped(field, draft.texts[field])]),
    ) as Record<TextField, string>,
    greetings: greetings(draft.greetings),
    groupGreetings: greetings(draft.groupGreetings),
    note: { ...draft.note, prompt: swapped("note", draft.note.prompt) },
  };
}

/** The numbers of the posts the texts name as `lithica:post/<id>`. */
export function postsNamed(texts: readonly NamedText[]): Set<number> {
  return new Set(
    texts.flatMap(({ text }) =>
      [...text.matchAll(/lithica:post\/([0-9]+)/g)].map((match) => Number(match[1])),
    ),
  );
}

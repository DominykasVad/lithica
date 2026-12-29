/**
 * Editing a card without losing any of it. A card carries data Lithica
 * doesn't know, so the card to save is the raw card as it was read, with
 * only the edited fields replaced: every field is compared with what it
 * showed when it was read, and one that shows the same is left as it is,
 * whatever it holds (or left missing).
 */

import type { CardVersion } from "@/post/queries";

type Json = Record<string, unknown>;

/** The texts of a card edited as they are, by their names in the card. */
export const TEXT_FIELDS = [
  "name",
  "nickname",
  "creator",
  "character_version",
  "creator_notes",
  "description",
  "personality",
  "scenario",
  "mes_example",
  "system_prompt",
  "post_history_instructions",
] as const;

export type TextField = (typeof TEXT_FIELDS)[number];

// edited in a field of one line, which holds no line breaks
const ONE_LINE: ReadonlySet<TextField> = new Set([
  "name",
  "nickname",
  "creator",
  "character_version",
]);

/** A greeting in the editor: its text, and what the card held in its place. */
export interface Greeting {
  /** tells the greetings apart while they are moved */
  key: number;
  text: string;
  /** the card's own value; undefined for one added here, or not in the card */
  raw: unknown;
  /** its place in the card's own list; null for one that isn't in it */
  place: number | null;
  /** added here: left empty, it isn't saved */
  added: boolean;
}

export type GreetingGroup = "greetings" | "groupGreetings";

export const NOTE_ROLES = ["system", "user", "assistant"] as const;

/** The Character's Note as its fields show it. */
export interface NoteDraft {
  prompt: string;
  /** as typed: a whole number from 0 */
  depth: string;
  /** one of NOTE_ROLES, or empty for a value that is none of them */
  role: string;
}

/** What the editor's fields hold. */
export interface CardDraft {
  texts: Record<TextField, string>;
  /** the first message, then the alternate greetings */
  greetings: Greeting[];
  groupGreetings: Greeting[];
  note: NoteDraft;
}

function isObject(value: unknown): value is Json {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * JSON as an object, its numbers kept to the digit: a whole number too large
 * for JavaScript would come out as another one, so it stays as it is written
 * (JSON.stringify writes it back). Browsers without `JSON.rawJSON` read it
 * as they read any number.
 */
export function parseExact(text: string): unknown {
  const { rawJSON } = JSON as { rawJSON?: (source: string) => unknown };
  const reviver = (_key: string, value: unknown, context?: { source?: string }) =>
    typeof value === "number" &&
    Number.isInteger(value) &&
    !Number.isSafeInteger(value) &&
    rawJSON &&
    context?.source
      ? rawJSON(context.source)
      : value;
  return JSON.parse(text, reviver);
}

/**
 * A V1 card is its fields; later versions name themselves and keep them in
 * `data`. An edited V1 card is saved as V3.
 */
export function isV1Card(card: Json): boolean {
  return card.spec === undefined || card.spec === null;
}

const isV2 = (card: Json) => card.spec === "chara_card_v2";

function fieldsOf(card: Json): Json {
  if (isV1Card(card)) {
    return card;
  }
  return isObject(card.data) ? card.data : {};
}

const V3 = { spec: "chara_card_v3", spec_version: "3.0" };

function withFields(card: Json, fields: Json, asV3: boolean): Json {
  if (isV1Card(card)) {
    return { ...V3, data: fields };
  }
  return { ...card, ...(asV3 ? V3 : {}), data: fields };
}

/** The value as a field shows it: a textarea has only `\n`; what is no text is empty. */
function shown(value: unknown, oneLine = false): string {
  if (typeof value !== "string") {
    return "";
  }
  return oneLine ? value.replace(/[\r\n]/g, "") : value.replace(/\r\n?/g, "\n");
}

/** The value to save for a text: the card's own while it shows the same. */
function edited(raw: unknown, text: string, oneLine = false): unknown {
  if (text === shown(raw, oneLine)) {
    return raw;
  }
  // a text whose line breaks were all \r\n gets them back
  const onlyCrLf =
    typeof raw === "string" &&
    raw.includes("\r\n") &&
    !/[\r\n]/.test(raw.replaceAll("\r\n", ""));
  return onlyCrLf ? text.replaceAll("\n", "\r\n") : text;
}

const asList = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);

const DEFAULT_DEPTH = "4";
const DEFAULT_ROLE = "system";

function noteOf(fields: Json): Json {
  const extensions = isObject(fields.extensions) ? fields.extensions : {};
  return isObject(extensions.depth_prompt) ? extensions.depth_prompt : {};
}

function noteDraftOf(fields: Json): NoteDraft {
  const note = noteOf(fields);
  const role = NOTE_ROLES.find((one) => one === note.role);
  return {
    prompt: shown(note.prompt),
    depth:
      note.depth === undefined
        ? DEFAULT_DEPTH
        : typeof note.depth === "number"
          ? String(note.depth)
          : "",
    role: role ?? (note.role === undefined ? DEFAULT_ROLE : ""),
  };
}

/** The fields of the editor, as the card fills them. */
export function cardDraftOf(card: Json): CardDraft {
  const fields = fieldsOf(card);
  let key = 0;
  const greeting = (raw: unknown, place: number): Greeting => ({
    key: key++,
    text: shown(raw),
    raw,
    place,
    added: false,
  });
  return {
    texts: Object.fromEntries(
      TEXT_FIELDS.map((name) => [name, shown(fields[name], ONE_LINE.has(name))]),
    ) as Record<TextField, string>,
    greetings: [fields.first_mes, ...asList(fields.alternate_greetings)].map(greeting),
    groupGreetings: asList(fields.group_only_greetings).map(greeting),
    note: noteDraftOf(fields),
  };
}

const isBlank = (text: string) => text.trim() === "";

/** The greetings that are saved, as the card is to hold them. */
function greetingValues(greetings: readonly Greeting[]): unknown[] {
  return greetings
    .filter((one) => !(one.added && isBlank(one.text)))
    .map((one) => edited(one.raw, one.text));
}

const sameList = (left: readonly unknown[], right: readonly unknown[]) =>
  left.length === right.length && left.every((one, i) => one === right[i]);

/** A greeting the card doesn't have (yet) is the empty text in a list. */
const inList = (value: unknown) => (value === undefined ? "" : value);

/** The edited fields alone, with their new values. */
function editedFields(fields: Json, draft: CardDraft): Json {
  const changed: Json = {};
  for (const name of TEXT_FIELDS) {
    const value = edited(fields[name], draft.texts[name], ONE_LINE.has(name));
    if (value !== fields[name]) {
      changed[name] = value;
    }
  }

  const [first, ...others] = greetingValues(draft.greetings);
  if (first !== fields.first_mes) {
    // no greeting left: the first message is empty
    changed.first_mes = inList(first);
  }
  for (const [name, values] of [
    ["alternate_greetings", others],
    ["group_only_greetings", greetingValues(draft.groupGreetings)],
  ] as const) {
    if (!sameList(values, asList(fields[name]))) {
      changed[name] = values.map(inList);
    }
  }

  const before = noteDraftOf(fields);
  const note: Json = {};
  if (draft.note.prompt !== before.prompt) {
    note.prompt = edited(noteOf(fields).prompt, draft.note.prompt);
  }
  if (draft.note.depth !== before.depth) {
    note.depth = Number(draft.note.depth);
  }
  if (draft.note.role !== before.role) {
    note.role = draft.note.role;
  }
  if (Object.keys(note).length > 0) {
    changed.extensions = {
      ...(isObject(fields.extensions) ? fields.extensions : {}),
      depth_prompt: { ...noteOf(fields), ...note },
    };
  }
  return changed;
}

/** What makes a V2 card a V3 one: a field only V3 has, filled where it wasn't. */
export function needsV3(
  card: Json,
  draft: CardDraft,
): { nickname: boolean; groupGreetings: boolean } {
  return {
    nickname:
      isV2(card) &&
      !isBlank(draft.texts.nickname) &&
      isBlank(shown(fieldsOf(card).nickname)),
    groupGreetings:
      isV2(card) &&
      draft.groupGreetings.some((one) => !isBlank(one.text) && isBlank(shown(one.raw))),
  };
}

/** The card to save, or null when nothing of it changed. */
export function editedCard(card: Json, draft: CardDraft): Json | null {
  const fields = fieldsOf(card);
  const changed = editedFields(fields, draft);
  if (Object.keys(changed).length === 0) {
    return null;
  }
  const v3 = needsV3(card, draft);
  return withFields(card, { ...fields, ...changed }, v3.nickname || v3.groupGreetings);
}

/** The card with the assets of another reading of it: an edit never changes them. */
export function withAssetsOf(card: Json, newest: Json): Json {
  const { assets: _assets, ...fields } = fieldsOf(card);
  const current = fieldsOf(newest);
  return withFields(
    card,
    "assets" in current ? { ...fields, assets: current.assets } : fields,
    false,
  );
}

/** The fields of a card that have a place of their own in the editor, or none. */
const SHOWN_ELSEWHERE: ReadonlySet<string> = new Set([
  ...TEXT_FIELDS,
  "first_mes",
  "alternate_greetings",
  "group_only_greetings",
  // the card's own tags: read-only, beside the post's
  "tags",
  // linked, never in the card: the server refuses it
  "character_book",
]);

/** The card's fields that no other part of the editor shows, in the card's order. */
export function otherFields(card: Json): [string, unknown][] {
  return Object.entries(fieldsOf(card))
    .filter(([name]) => !SHOWN_ELSEWHERE.has(name))
    .map(([name, value]) => [name, name === "extensions" ? withoutNote(value) : value]);
}

/** The extensions without the Character's Note, which has its own fields. */
function withoutNote(extensions: unknown): unknown {
  if (!isObject(extensions)) {
    return extensions;
  }
  const { depth_prompt: _note, ...others } = extensions;
  return others;
}

/** A value as it is shown and edited: JSON, two spaces. */
export const asJson = (value: unknown): string => JSON.stringify(value, null, 2) ?? "";

/**
 * A raw card in the shape the comparison reads. Both sides of a comparison
 * go through here, so nothing but the cards can differ.
 */
export function comparedCard(card: Json): CardVersion {
  const fields = fieldsOf(card);
  const text = (name: string) => shown(fields[name]);
  const texts = (name: string) => asList(fields[name]).map((one) => shown(one));
  const extensions = isObject(fields.extensions) ? fields.extensions : {};
  const note = noteDraftOf(fields);
  return {
    spec: isV1Card(card)
      ? "v1"
      : String(card.spec).replace(/^chara_card_(?=v\d+$)/, ""),
    name: text("name"),
    nickname: text("nickname"),
    creator: text("creator"),
    characterVersion: text("character_version"),
    creatorNotes: text("creator_notes"),
    description: text("description"),
    personality: text("personality"),
    scenario: text("scenario"),
    firstMessage: text("first_mes"),
    alternateGreetings: texts("alternate_greetings"),
    groupOnlyGreetings: texts("group_only_greetings"),
    exampleMessages: text("mes_example"),
    systemPrompt: text("system_prompt"),
    postHistoryInstructions: text("post_history_instructions"),
    characterNote:
      extensions.depth_prompt === undefined
        ? null
        : {
            prompt: note.prompt,
            depth: Number(note.depth),
            // any text: it is only shown
            role: (note.role || "unknown") as (typeof NOTE_ROLES)[number],
          },
  };
}

/** The tags in the card itself, as texts. */
export const ownTags = (card: Json): string[] =>
  asList(fieldsOf(card).tags).map((tag) =>
    typeof tag === "string" ? tag : asJson(tag),
  );

/** Why an edited card can't be saved, or null. */
export function cardProblem(card: Json, draft: CardDraft): string | null {
  if (isBlank(draft.texts.name)) {
    return "The name can't be empty.";
  }
  if (
    draft.note.depth !== noteDraftOf(fieldsOf(card)).depth &&
    !(/^\d+$/.test(draft.note.depth) && Number.isSafeInteger(Number(draft.note.depth)))
  ) {
    return "The depth of the Character's Note is a whole number from 0.";
  }
  return null;
}

/** The greetings with a new, empty one at the end. */
export function addGreeting(greetings: readonly Greeting[], key: number): Greeting[] {
  return [...greetings, { key, text: "", raw: undefined, place: null, added: true }];
}

/** The greetings with the one at `from` a place up (-1) or down (1). */
export function moveGreeting(
  greetings: readonly Greeting[],
  from: number,
  by: -1 | 1,
): Greeting[] {
  const next = [...greetings];
  const [moved, other] = [next[from], next[from + by]];
  if (moved && other) {
    next[from] = other;
    next[from + by] = moved;
  }
  return next;
}

/**
 * Editing a lorebook without losing any of it, as `editing.ts` does for a
 * card: the book to save is the raw book as it was read, with only the
 * edited fields replaced. An entry holds what was edited of it and nothing
 * else, so one that shows what it showed is saved as it is, whatever it
 * holds. What isn't an entry stays in its place in the list.
 *
 * An entry is never changed, only replaced: what is worked out of one is
 * kept with it, so that a change of one entry works out only that one.
 */
import type { LorebookEntry, LorebookVersion } from "@/post/queries";
import { entryTitle } from "./lorebook";
import {
  asJson,
  asList,
  edited,
  type FormKeys,
  isBlank,
  isObject,
  type Json,
  jsonEdit,
  type OtherEdit,
  sameList,
  shown,
  withoutKeys,
} from "./rawJson";

/** What the form of an entry holds. Numbers are as typed. */
export interface EntryFields {
  name: string;
  enabled: boolean;
  constant: boolean;
  keys: readonly string[];
  secondaryKeys: readonly string[];
  /** one of SECONDARY_LOGIC, or OTHER */
  secondaryLogic: string;
  content: string;
  /** one of POSITIONS, or OTHER */
  position: string;
  depth: string;
  /** one of ROLES, or OTHER */
  role: string;
  order: string;
  probability: string;
  sticky: string;
  cooldown: string;
  delay: string;
  group: string;
  groupWeight: string;
  /** "" is as the program is set */
  caseSensitive: "" | "yes" | "no";
  regex: boolean;
}

/** A value that is none of a choice's: shown as such, and kept until one is chosen. */
export const OTHER = "other";

export const NO_SECONDARY = "off";
const AND_ANY = "0";
/** `extensions.selectiveLogic`, in the order offered. */
export const SECONDARY_LOGIC: readonly (readonly [string, string])[] = [
  [NO_SECONDARY, "Not used"],
  [AND_ANY, "Any (AND ANY)"],
  ["3", "All (AND ALL)"],
  ["2", "Not any (NOT ANY)"],
  ["1", "Not all (NOT ALL)"],
];

export const AT_DEPTH = "4";
/** `extensions.position`: those that can be chosen, and those only kept. */
export const POSITIONS: readonly (readonly [string, string])[] = [
  ["0", "Before character"],
  ["1", "After character"],
  [AT_DEPTH, "At depth"],
];
export const KEPT_POSITIONS: readonly (readonly [string, string])[] = [
  ["2", "Before author\u2019s note"],
  ["3", "After author\u2019s note"],
  ["5", "Before examples"],
  ["6", "After examples"],
  ["7", "Outlet"],
];

/** `extensions.role`. */
export const ROLES: readonly (readonly [string, string])[] = [
  ["0", "System"],
  ["1", "User"],
  ["2", "Assistant"],
];

/** An entry in the editor. */
export interface EntryDraft {
  /** tells the entries apart while they are moved */
  readonly key: number;
  /** the book's own value; what an added entry started as */
  readonly raw: unknown;
  /** its place in the book's own list; null for one added here */
  readonly place: number | null;
  /** only the fields that show something else than `raw` does */
  readonly edits: Readonly<Partial<EntryFields>>;
  /** what was typed under the entry's Other data, by the field's name */
  readonly other: ReadonlyMap<string, OtherEdit>;
  /** `extensions.display_index` after a move */
  readonly displayIndex?: unknown;
}

export interface BookFields {
  name: string;
  description: string;
  /** as typed; empty is none */
  scanDepth: string;
  tokenBudget: string;
  recursive: boolean;
}

/** What the editor's fields hold. */
export interface BookDraft {
  fields: BookFields;
  /** null: the book's `entries` is no list */
  entries: readonly EntryDraft[] | null;
  /** what was typed under Other data, by the field's name */
  other: ReadonlyMap<string, OtherEdit>;
}

/** The value kept with its key: worked out once for each. */
export function remembered<K extends object, V>(work: (key: K) => V): (key: K) => V {
  const known = new WeakMap<K, V>();
  return (key) => {
    if (!known.has(key)) {
      known.set(key, work(key));
    }
    return known.get(key) as V;
  };
}

/** A number too large for JavaScript is an object that holds how it is written. */
const isRawNumber = (value: unknown): value is { rawJSON: string } =>
  (JSON as { isRawJSON?: (value: unknown) => boolean }).isRawJSON?.(value) ?? false;

const isEntryValue = (value: unknown): value is Json =>
  isObject(value) && !isRawNumber(value);

/** Whether it is an entry at all: anything else in the list is only kept. */
export const isEntry = (entry: EntryDraft): boolean => isEntryValue(entry.raw);

const extensionsOf = (entry: Json): Json =>
  isObject(entry.extensions) ? entry.extensions : {};

/** A number as its field shows it: also a text, as it is written. */
function numberText(value: unknown, missing: string): string {
  if (value === undefined || value === null) {
    return missing;
  }
  if (typeof value === "number" || typeof value === "string") {
    return String(value);
  }
  return isRawNumber(value) ? value.rawJSON : "";
}

const textsOf = (value: unknown): string[] =>
  asList(value).filter((one): one is string => typeof one === "string");

/** A choice's value as its option names it. */
function choice(
  value: unknown,
  options: readonly (readonly [string, string])[],
  missing: string,
): string {
  if (value === undefined || value === null) {
    return missing;
  }
  const found = options.find(
    ([one]) => typeof value === "number" && one === String(value),
  );
  return found?.[0] ?? OTHER;
}

const flag = (value: unknown): boolean | null =>
  typeof value === "boolean" ? value : null;

/**
 * The fields as an entry fills them: `extensions` first, then the format's
 * own field, then what SillyTavern takes for a missing one.
 */
const fieldsOf = remembered((entry: Json): EntryFields => {
  const extensions = extensionsOf(entry);
  const caseSensitive = flag(extensions.case_sensitive) ?? flag(entry.case_sensitive);
  return {
    name: shown(entry.name, true) || shown(entry.comment, true),
    // a missing one is on in Lithica's lists
    enabled: entry.enabled !== false,
    constant: entry.constant === true,
    keys: textsOf(entry.keys),
    secondaryKeys: textsOf(entry.secondary_keys),
    secondaryLogic:
      entry.selective === true
        ? choice(extensions.selectiveLogic, SECONDARY_LOGIC, AND_ANY)
        : NO_SECONDARY,
    content: shown(entry.content),
    position: choice(
      extensions.position,
      [...POSITIONS, ...KEPT_POSITIONS],
      entry.position === "before_char" ? "0" : "1",
    ),
    depth: numberText(extensions.depth, "4"),
    role: choice(extensions.role, ROLES, "0"),
    order: numberText(entry.insertion_order, "100"),
    probability: numberText(extensions.probability, "100"),
    sticky: numberText(extensions.sticky, ""),
    cooldown: numberText(extensions.cooldown, ""),
    delay: numberText(extensions.delay, ""),
    group: shown(extensions.group, true),
    groupWeight: numberText(extensions.group_weight, "100"),
    caseSensitive: caseSensitive === null ? "" : caseSensitive ? "yes" : "no",
    regex: entry.use_regex === true,
  };
});

const NO_FIELDS: Json = {};

/** What the entry's form shows. */
export const entryFields = remembered(
  (entry: EntryDraft): EntryFields => ({
    ...fieldsOf(isEntryValue(entry.raw) ? entry.raw : NO_FIELDS),
    ...entry.edits,
  }),
);

const sameField = (left: unknown, right: unknown): boolean =>
  Array.isArray(left) && Array.isArray(right) ? sameList(left, right) : left === right;

/** The entry with other values in its fields; one set back is no edit. */
export function withFields(entry: EntryDraft, part: Partial<EntryFields>): EntryDraft {
  const read = fieldsOf(isEntryValue(entry.raw) ? entry.raw : NO_FIELDS);
  const now = entryFields(entry);
  const all = { ...part };
  if (part.secondaryKeys && part.secondaryLogic === undefined) {
    const some = part.secondaryKeys.length > 0;
    if (some && now.secondaryKeys.length === 0 && now.secondaryLogic === NO_SECONDARY) {
      // the first one: it is there to be used
      all.secondaryLogic = AND_ANY;
    } else if (
      !some &&
      read.secondaryLogic === NO_SECONDARY &&
      now.secondaryLogic === AND_ANY
    ) {
      all.secondaryLogic = NO_SECONDARY;
    }
  }
  const edits = Object.fromEntries(
    Object.entries({ ...entry.edits, ...all }).filter(
      ([name, value]) => !sameField(value, read[name as keyof EntryFields]),
    ),
  );
  return { ...entry, edits };
}

/** The keys as the entry is to hold them: what is no text stays in its place. */
function keyList(raw: unknown, keys: readonly string[]): unknown[] {
  const list: unknown[] = [...keys];
  for (const [i, one] of asList(raw).entries()) {
    if (typeof one !== "string") {
      list.splice(Math.min(i, list.length), 0, one);
    }
  }
  return list;
}

interface NumberField {
  label: string;
  least: number;
  most: number;
  /** left empty, it is none */
  optional: boolean;
}

const FROM_ZERO = { least: 0, most: Number.MAX_SAFE_INTEGER, optional: false };
const MESSAGES = { ...FROM_ZERO, optional: true };

const NUMBERS = {
  depth: { label: "Depth", ...FROM_ZERO },
  order: { ...FROM_ZERO, label: "Order", least: Number.MIN_SAFE_INTEGER },
  probability: { ...FROM_ZERO, label: "Probability", most: 100 },
  sticky: { label: "Sticky", ...MESSAGES },
  cooldown: { label: "Cooldown", ...MESSAGES },
  delay: { label: "Delay", ...MESSAGES },
  groupWeight: { label: "Group weight", ...FROM_ZERO },
} satisfies Record<string, NumberField>;

const BOOK_NUMBERS = {
  scanDepth: { label: "Scan depth", ...MESSAGES },
  tokenBudget: { label: "Token budget", ...MESSAGES },
} satisfies Record<string, NumberField>;

function numberProblem(
  text: string,
  { label, least, most, optional }: NumberField,
): string | null {
  const typed = text.trim();
  if (typed === "" && optional) {
    return null;
  }
  const value = Number(typed);
  if (/^-?\d+$/.test(typed) && value >= least && value <= most) {
    return null;
  }
  const range =
    most === 100 ? ` from ${least} to ${most}` : least === 0 ? " from 0" : "";
  return `${label} has to be a whole number${range}${optional ? ", or empty" : ""}.`;
}

const numberValue = (text: string) => (text.trim() === "" ? null : Number(text));

/** Why each edited number can't be saved, by its field. */
export const numberProblems = remembered(
  (entry: EntryDraft): Partial<Record<keyof EntryFields, string>> => {
    const problems: Partial<Record<keyof EntryFields, string>> = {};
    for (const [name, field] of Object.entries(NUMBERS)) {
      const text = entry.edits[name as keyof typeof NUMBERS];
      // the depth is out of sight anywhere but at a depth
      if (
        text === undefined ||
        (name === "depth" && entryFields(entry).position !== AT_DEPTH)
      ) {
        continue;
      }
      const problem = numberProblem(text, field);
      if (problem !== null) {
        problems[name as keyof typeof NUMBERS] = problem;
      }
    }
    return problems;
  },
);

/** The entry has a probability that the program doesn't use; an edited one is used. */
export const isProbabilityOff = (entry: EntryDraft): boolean =>
  entry.edits.probability === undefined &&
  isEntryValue(entry.raw) &&
  extensionsOf(entry.raw).useProbability === false;

/** The extensions the entry's form shows. */
export const ENTRY_KEYS: FormKeys = {
  keys: new Set([
    "selectiveLogic",
    "position",
    "depth",
    "role",
    "probability",
    "useProbability",
    "sticky",
    "cooldown",
    "delay",
    "group",
    "group_weight",
    "case_sensitive",
  ]),
  elsewhere: "These settings are in the form above.",
};

/** The entry's own fields that its form shows. */
const ENTRY_FORM: ReadonlySet<string> = new Set([
  "name",
  "comment",
  "enabled",
  "constant",
  "keys",
  "secondary_keys",
  "selective",
  "content",
  "position",
  "insertion_order",
  "case_sensitive",
  "use_regex",
]);

/** The entry as read, with the place among the entries it was moved to. */
const movedRaw = remembered((entry: EntryDraft): Json => {
  const raw = isEntryValue(entry.raw) ? entry.raw : NO_FIELDS;
  return entry.displayIndex === undefined
    ? raw
    : {
        ...raw,
        extensions: { ...extensionsOf(raw), display_index: entry.displayIndex },
      };
});

/** The edited fields of the format's own, and those of the extensions. */
function editedValues(entry: EntryDraft, raw: Json): [Json, Json] {
  const { edits } = entry;
  const own: Json = {};
  const extensions: Json = {};
  const number = (
    name: keyof typeof NUMBERS,
    write: (value: number | null) => void,
  ) => {
    const text = edits[name];
    if (text !== undefined && numberProblem(text, NUMBERS[name]) === null) {
      write(numberValue(text));
    }
  };
  if (edits.name !== undefined) {
    own.comment = edits.name;
    if (typeof raw.name === "string") {
      own.name = edits.name;
    }
  }
  if (edits.enabled !== undefined) {
    own.enabled = edits.enabled;
  }
  if (edits.constant !== undefined) {
    own.constant = edits.constant;
  }
  if (edits.keys) {
    own.keys = keyList(raw.keys, edits.keys);
  }
  if (edits.secondaryKeys) {
    own.secondary_keys = keyList(raw.secondary_keys, edits.secondaryKeys);
  }
  if (edits.secondaryLogic !== undefined) {
    own.selective = edits.secondaryLogic !== NO_SECONDARY;
    if (edits.secondaryLogic !== NO_SECONDARY) {
      extensions.selectiveLogic = Number(edits.secondaryLogic);
    }
  }
  if (edits.content !== undefined) {
    own.content = edited(raw.content, edits.content);
  }
  if (edits.position !== undefined) {
    // SillyTavern reads the first, Lumiverse the second
    extensions.position = Number(edits.position);
    own.position = edits.position === "0" ? "before_char" : "after_char";
  }
  number("depth", (value) => {
    extensions.depth = value;
  });
  if (edits.role !== undefined) {
    extensions.role = Number(edits.role);
  }
  number("order", (value) => {
    own.insertion_order = value;
  });
  number("probability", (value) => {
    extensions.probability = value;
    extensions.useProbability = true;
  });
  number("sticky", (value) => {
    extensions.sticky = value;
  });
  number("cooldown", (value) => {
    extensions.cooldown = value;
  });
  number("delay", (value) => {
    extensions.delay = value;
  });
  if (edits.group !== undefined) {
    extensions.group = edits.group;
  }
  number("groupWeight", (value) => {
    extensions.group_weight = value;
  });
  if (edits.caseSensitive !== undefined) {
    // read from either, as the position is
    const value = edits.caseSensitive === "" ? null : edits.caseSensitive === "yes";
    own.case_sensitive = value;
    extensions.case_sensitive = value;
  }
  if (edits.regex !== undefined) {
    own.use_regex = edits.regex;
  }
  return [own, extensions];
}

/** The typed fields that can be saved; the extensions apart. */
const typedValues = (other: ReadonlyMap<string, OtherEdit>): Json =>
  Object.fromEntries(
    [...other]
      .filter(
        ([name, { changed, problem }]) =>
          name !== "extensions" && changed && problem === null,
      )
      .map(([name, { value }]) => [name, value]),
  );

/** The extensions as typed, if they were, and can be saved. */
function typedExtensions(other: ReadonlyMap<string, OtherEdit>): Json | null {
  const typed = other.get("extensions");
  return typed?.changed && typed.problem === null ? (typed.value as Json) : null;
}

/** The entry to save: the book's own value while nothing of it changed. */
export const entryValue = remembered((entry: EntryDraft): unknown => {
  const { raw } = entry;
  if (!isEntryValue(raw)) {
    return raw;
  }
  const [own, inExtensions] = editedValues(entry, raw);
  const others = typedValues(entry.other);
  const typed = typedExtensions(entry.other);
  const moved = movedRaw(entry);
  const base = typed
    ? {
        ...typed,
        ...Object.fromEntries(
          Object.entries(extensionsOf(raw)).filter(([key]) => ENTRY_KEYS.keys.has(key)),
        ),
      }
    : extensionsOf(moved);
  const newExtensions = typed !== null || Object.keys(inExtensions).length > 0;
  if (
    !newExtensions &&
    moved === raw &&
    Object.keys(own).length === 0 &&
    Object.keys(others).length === 0
  ) {
    return raw;
  }
  return {
    ...moved,
    ...others,
    ...own,
    ...(newExtensions ? { extensions: { ...base, ...inExtensions } } : {}),
  };
});

/** The fields of an entry under its Other data, in the entry's order. */
export function entryOtherNames(entry: EntryDraft): string[] {
  return [
    ...new Set([
      ...Object.keys(movedRaw(entry)).filter((name) => !ENTRY_FORM.has(name)),
      ...entry.other.keys(),
    ]),
  ];
}

const formOf = (name: string) => (name === "extensions" ? ENTRY_KEYS : undefined);

export function entryOtherText(entry: EntryDraft, name: string): string {
  const value = movedRaw(entry)[name];
  return asJson(name === "extensions" ? withoutKeys(value, ENTRY_KEYS) : value);
}

export function withEntryOther(
  entry: EntryDraft,
  name: string,
  text: string,
): EntryDraft {
  const edit = jsonEdit(movedRaw(entry)[name], text, formOf(name));
  return { ...entry, other: new Map(entry.other).set(name, edit) };
}

const BOOK_FORM: ReadonlySet<string> = new Set([
  "name",
  "description",
  "scan_depth",
  "token_budget",
  "recursive_scanning",
]);

const hasEntries = (book: Json) =>
  book.entries === undefined || Array.isArray(book.entries);

/** The book's fields that no other tab shows: `entries` too, where it is no list. */
export function bookOtherNames(book: Json, other: BookDraft["other"]): string[] {
  return [
    ...new Set([
      ...Object.keys(book).filter(
        (name) => !BOOK_FORM.has(name) && !(name === "entries" && hasEntries(book)),
      ),
      ...other.keys(),
    ]),
  ];
}

export const bookOtherEdit = (book: Json, name: string, text: string): OtherEdit =>
  jsonEdit(book[name], text);

const bookFieldsOf = (book: Json): BookFields => ({
  name: shown(book.name, true),
  description: shown(book.description),
  scanDepth: numberText(book.scan_depth, ""),
  tokenBudget: numberText(book.token_budget, ""),
  recursive: book.recursive_scanning === true,
});

/** The fields of the editor, as the book fills them. */
export function bookDraftOf(book: Json): BookDraft {
  return {
    fields: bookFieldsOf(book),
    entries: hasEntries(book)
      ? asList(book.entries).map((raw, place) => ({
          key: place,
          raw,
          place,
          edits: {},
          other: new Map(),
        }))
      : null,
    other: new Map(),
  };
}

/** Added and left with nothing in it: it isn't saved. */
export function isLeftEmpty(entry: EntryDraft): boolean {
  if (entry.place !== null) {
    return false;
  }
  const { name, keys, secondaryKeys, content } = entryFields(entry);
  return isBlank(name) && isBlank(content) && keys.length + secondaryKeys.length === 0;
}

/** Something typed in it can't be saved: a change all the same. */
const hasProblem = (entry: EntryDraft): boolean => entryProblem(entry) !== null;

/** The book to save, or null when nothing of it changed. */
export function editedBook(book: Json, draft: BookDraft): Json | null {
  const changed = new Map<string, unknown>();
  const gone = new Set<string>();
  const read = bookFieldsOf(book);
  const { fields } = draft;
  if (fields.name !== read.name) {
    changed.set("name", fields.name);
  }
  if (fields.description !== read.description) {
    changed.set("description", edited(book.description, fields.description));
  }
  for (const [name, own] of [
    ["scanDepth", "scan_depth"],
    ["tokenBudget", "token_budget"],
  ] as const) {
    if (fields[name] === read[name]) {
      continue;
    }
    if (numberProblem(fields[name], BOOK_NUMBERS[name]) !== null) {
      // a change still, though not one that can be saved
      changed.set(own, book[own]);
    } else if (isBlank(fields[name])) {
      gone.add(own);
    } else {
      changed.set(own, numberValue(fields[name]));
    }
  }
  if (fields.recursive !== read.recursive) {
    changed.set("recursive_scanning", fields.recursive);
  }
  for (const [name, { value, changed: isChanged, problem }] of draft.other) {
    if (problem !== null) {
      changed.set(name, book[name]);
    } else if (isChanged) {
      changed.set(name, value);
    }
  }
  if (draft.entries) {
    const before = asList(book.entries);
    const entries = draft.entries.filter((entry) => !isLeftEmpty(entry));
    const values = entries.map(entryValue);
    if (!sameList(values, before) || entries.some(hasProblem)) {
      changed.set("entries", values);
    }
  }
  if (changed.size === 0 && gone.size === 0) {
    return null;
  }
  // from a map: a field may have any name, `__proto__` too
  const next = { ...book, ...Object.fromEntries(changed) };
  return gone.size === 0
    ? next
    : Object.fromEntries(Object.entries(next).filter(([name]) => !gone.has(name)));
}

/** An entry in the shape the API answers with: odd values are left out. */
const answered = remembered((entry: Json): LorebookEntry => {
  const text = (value: unknown) => (typeof value === "string" ? value : "");
  const number = (value: unknown) => (typeof value === "number" ? value : null);
  const id = isRawNumber(entry.id) ? entry.id.rawJSON : entry.id;
  return {
    keys: textsOf(entry.keys),
    secondaryKeys: textsOf(entry.secondary_keys),
    content: text(entry.content),
    enabled: flag(entry.enabled),
    order: number(entry.insertion_order),
    name: text(entry.name),
    comment: text(entry.comment),
    constant: flag(entry.constant),
    selective: flag(entry.selective),
    caseSensitive: flag(entry.case_sensitive),
    useRegex: flag(entry.use_regex),
    position: text(entry.position) || null,
    priority: number(entry.priority),
    id: typeof id === "string" ? id : number(id),
    extensions: extensionsOf(entry),
  };
});

/** The entry as the lists show it. */
export const listedEntry = (entry: EntryDraft): LorebookEntry =>
  answered(isEntry(entry) ? (entryValue(entry) as Json) : NO_FIELDS);

/** What the API's answers leave out of an entry or a book, for a comparison. */
export type WithOther<T> = T & { other?: Json };

const ANSWERED: ReadonlySet<string> = new Set([
  ...ENTRY_FORM,
  "id",
  "priority",
  "extensions",
]);

const without = (fields: Json, names: ReadonlySet<string>): Json =>
  Object.fromEntries(Object.entries(fields).filter(([name]) => !names.has(name)));

/**
 * A raw book in the shape the comparison reads. Both sides of a comparison
 * go through here, so nothing but the books can differ.
 */
export function comparedBook(book: Json): LorebookVersion {
  const number = (value: unknown) => (typeof value === "number" ? value : null);
  const lorebook: WithOther<NonNullable<LorebookVersion["lorebook"]>> = {
    name: shown(book.name),
    description: shown(book.description),
    scanDepth: number(book.scan_depth),
    tokenBudget: number(book.token_budget),
    recursiveScanning: flag(book.recursive_scanning),
    extensions: extensionsOf(book),
    entries: asList(book.entries)
      .filter(isEntryValue)
      .map(
        (entry): WithOther<LorebookEntry> => ({
          ...answered(entry),
          other: without(entry, ANSWERED),
        }),
      ),
    other: without(
      book,
      new Set([...BOOK_FORM, "extensions", ...(hasEntries(book) ? ["entries"] : [])]),
    ),
  };
  return { name: lorebook.name, lorebook };
}

/** Why an edited book can't be saved, and the entry it is about. */
export interface BookProblem {
  text: string;
  /** the entry's key and name; null for the book itself */
  entry: { key: number; title: string } | null;
}

const entryProblem = remembered((entry: EntryDraft): string | null => {
  const [number] = Object.values(numberProblems(entry));
  if (number) {
    return number;
  }
  for (const [name, { problem }] of entry.other) {
    if (problem !== null) {
      return `${name}: ${problem}`;
    }
  }
  return null;
});

export const titleOf = (entry: EntryDraft, index: number): string =>
  entryTitle({ index, entry: listedEntry(entry) });

/** Why an edited number of the book can't be saved. */
export function bookNumberProblem(
  book: Json,
  { fields }: BookDraft,
  name: keyof typeof BOOK_NUMBERS,
): string | null {
  return fields[name] === bookFieldsOf(book)[name]
    ? null
    : numberProblem(fields[name], BOOK_NUMBERS[name]);
}

export function bookProblem(book: Json, draft: BookDraft): BookProblem | null {
  for (const name of ["scanDepth", "tokenBudget"] as const) {
    const problem = bookNumberProblem(book, draft, name);
    if (problem !== null) {
      return { text: problem, entry: null };
    }
  }
  for (const [name, { problem }] of draft.other) {
    if (problem !== null) {
      return { text: `${name}: ${problem}`, entry: null };
    }
  }
  for (const [index, entry] of (draft.entries ?? []).entries()) {
    const text = entryProblem(entry);
    if (text !== null && !isLeftEmpty(entry)) {
      return { text, entry: { key: entry.key, title: titleOf(entry, index) } };
    }
  }
  return null;
}

const idOf = (value: unknown): unknown => (isEntryValue(value) ? value.id : undefined);

/** A whole number however it is written; SillyTavern takes 5 and "5" for the same id. */
function wholeNumber(value: unknown): bigint | null {
  const text = isRawNumber(value) ? value.rawJSON : value;
  return (typeof text === "number" && Number.isSafeInteger(text)) ||
    (typeof text === "string" && /^-?\d+$/.test(text))
    ? BigInt(text)
    : null;
}

/**
 * The `id` of an entry added to the book, as fields to spread: none where no
 * entry has one. Entries of the book that were removed count too, so that no
 * other entry is taken for them.
 */
function newId(book: Json, entries: readonly EntryDraft[]): Json {
  const ids = [
    ...asList(book.entries).map(idOf),
    ...entries.map((entry) => idOf(entryValue(entry))),
  ].filter((id) => id !== undefined && id !== null && id !== "");
  if (ids.length === 0) {
    return {};
  }
  let largest = 0n;
  for (const id of ids) {
    const number = wholeNumber(id);
    if (number !== null && number > largest) {
      largest = number;
    }
  }
  const next = largest + 1n;
  const { rawJSON } = JSON as { rawJSON?: (source: string) => unknown };
  return {
    id:
      next <= BigInt(Number.MAX_SAFE_INTEGER) || !rawJSON
        ? Number(next)
        : rawJSON(String(next)),
  };
}

const newKey = (entries: readonly EntryDraft[]) =>
  entries.reduce((most, { key }) => Math.max(most, key), -1) + 1;

/** An entry that isn't in the book yet, as another version of it may need it. */
export function addedEntry(
  book: Json,
  entries: readonly EntryDraft[],
  /** what it starts as; a new, empty entry without */
  from?: Json,
): EntryDraft {
  const { id: _id, ...fields } = from ?? {
    // SillyTavern reads a missing one as off
    enabled: true,
    keys: [],
    content: "",
    extensions: {},
    insertion_order: 100,
    constant: false,
    selective: false,
    use_regex: false,
    position: "after_char",
  };
  return {
    key: newKey(entries),
    raw: { ...fields, ...newId(book, entries) },
    place: null,
    edits: {},
    other: new Map(),
  };
}

/** The entries with a new one at the end. */
export function addEntry(book: Json, entries: readonly EntryDraft[]): EntryDraft[] {
  return [...entries, addedEntry(book, entries)];
}

/** The entries with a copy of one right below it, what can't be saved included. */
export function duplicateEntry(
  book: Json,
  entries: readonly EntryDraft[],
  key: number,
): EntryDraft[] {
  const at = entries.findIndex((one) => one.key === key);
  const source = entries[at];
  if (!source) {
    return [...entries];
  }
  const other = new Map(source.other);
  // the copy has an id of its own
  other.delete("id");
  const copy = {
    ...addedEntry(book, entries, source.raw as Json),
    edits: source.edits,
    other,
    displayIndex: source.displayIndex,
  };
  return entries.toSpliced(at + 1, 0, copy);
}

/** The place an entry moves to: past what is no entry; null at the end of the list. */
export function neighbour(
  entries: readonly EntryDraft[],
  key: number,
  by: -1 | 1,
): number | null {
  let at = entries.findIndex((one) => one.key === key) + by;
  while (entries[at] && !isEntry(entries[at] as EntryDraft)) {
    at += by;
  }
  return entries[at] ? at : null;
}

const displayIndexOf = (entry: EntryDraft): unknown =>
  extensionsOf(entryValue(entry) as Json).display_index ?? undefined;

function withDisplayIndex(entry: EntryDraft, index: unknown): EntryDraft {
  const typed = typedExtensions(entry.other);
  if (typed) {
    return withEntryOther(
      entry,
      "extensions",
      asJson({ ...typed, display_index: index }),
    );
  }
  const own = extensionsOf(entry.raw as Json).display_index;
  return { ...entry, displayIndex: index === own ? undefined : index };
}

/** The entries with one of them a place up (-1) or down (1). */
export function moveEntry(
  entries: readonly EntryDraft[],
  key: number,
  by: -1 | 1,
): EntryDraft[] {
  const next = [...entries];
  const from = entries.findIndex((one) => one.key === key);
  const to = neighbour(entries, key, by);
  const moved = entries[from];
  const other = to === null ? undefined : entries[to];
  if (to === null || !moved || !other) {
    return next;
  }
  const [mine, theirs] = [displayIndexOf(moved), displayIndexOf(other)];
  const both = mine !== undefined && theirs !== undefined;
  next[to] = both ? withDisplayIndex(moved, theirs) : moved;
  next[from] = both ? withDisplayIndex(other, mine) : other;
  return next;
}

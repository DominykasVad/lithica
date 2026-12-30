import {
  ENTRY_KEYS,
  KEPT_POSITIONS,
  POSITIONS,
  ROLES,
  SECONDARY_LOGIC,
  type WithOther,
} from "@/card/bookEditing";
import { asJson, withoutKeys } from "@/card/rawJson";
import type { LorebookEntry, LorebookVersion } from "@/post/queries";

export interface FlagChange {
  label: string;
  before: string;
  after: string;
}

export interface BookFieldChange {
  label: string;
  oldText: string;
  newText: string;
}

export interface EntryDiff {
  key: string;
  status: "added" | "removed" | "changed";
  title: string;
  oldEntry?: LorebookEntry;
  newEntry?: LorebookEntry;
  flags: FlagChange[];
  /** the fields no setting is shown for, as JSON */
  other: BookFieldChange[];
}

export interface LorebookDiffResult {
  matchedBy: "id" | "position";
  /** entries of both, matched by id, in another order */
  reordered: boolean;
  bookFields: BookFieldChange[];
  entries: EntryDiff[];
}

function formatFlag(value: boolean | number | string | null | undefined): string {
  if (value === null || value === undefined || value === "") {
    return "unset";
  }
  if (typeof value === "boolean") {
    return value ? "yes" : "no";
  }
  return String(value);
}

function arraysEqual(
  a: readonly string[] | undefined,
  b: readonly string[] | undefined,
): boolean {
  const left = a ?? [];
  const right = b ?? [];
  if (left.length !== right.length) {
    return false;
  }
  for (let i = 0; i < left.length; i++) {
    if (left[i] !== right[i]) {
      return false;
    }
  }
  return true;
}

function entryTitle(entry: LorebookEntry, fallbackIndex: number): string {
  return (
    entry.name?.trim() ||
    entry.comment?.trim() ||
    entry.keys?.find((key) => key.trim())?.trim() ||
    `Entry ${fallbackIndex + 1}`
  );
}

const FLAG_SPECS: [keyof LorebookEntry, string][] = [
  ["enabled", "Enabled"],
  ["constant", "Constant"],
  ["selective", "Selective"],
  ["order", "Order"],
  ["position", "Position"],
  ["priority", "Priority"],
  ["caseSensitive", "Case sensitive"],
  ["useRegex", "Regular expressions"],
];

type Names = readonly (readonly [string, string])[];

/** The settings in `extensions`, with the names of their values. */
const EXTENSION_SPECS: [string, string, Names?][] = [
  ["selectiveLogic", "Secondary key logic", SECONDARY_LOGIC],
  ["position", "Position", [...POSITIONS, ...KEPT_POSITIONS]],
  ["depth", "Depth"],
  ["role", "Role", ROLES],
  ["probability", "Probability"],
  ["useProbability", "Probability used"],
  ["sticky", "Sticky"],
  ["cooldown", "Cooldown"],
  ["delay", "Delay"],
  ["group", "Group"],
  ["group_weight", "Group weight"],
  ["case_sensitive", "Case sensitive"],
];

function changedFlags(oldEntry: LorebookEntry, newEntry: LorebookEntry): FlagChange[] {
  const changes = new Map<string, FlagChange>();
  const compare = (label: string, before: unknown, after: unknown, names?: Names) => {
    if (JSON.stringify(before ?? null) === JSON.stringify(after ?? null)) {
      return;
    }
    const text = (value: unknown) =>
      names?.find(([one]) => one === String(value))?.[1] ??
      formatFlag(
        typeof value === "object" && value !== null
          ? JSON.stringify(value)
          : (value as string | undefined),
      );
    changes.set(label, { label, before: text(before), after: text(after) });
  };
  for (const [field, label] of FLAG_SPECS) {
    compare(label, oldEntry[field], newEntry[field]);
  }
  // last: position and case are in both places, and the extensions say more
  for (const [key, label, names] of EXTENSION_SPECS) {
    compare(label, oldEntry.extensions?.[key], newEntry.extensions?.[key], names);
  }
  return [...changes.values()];
}

type Fields = Record<string, unknown>;

/** The fields that differ, as JSON; one that is missing is empty. */
function changedJson(before: Fields, after: Fields): BookFieldChange[] {
  const json = (fields: Fields, name: string) =>
    Object.hasOwn(fields, name) ? asJson(fields[name]) : "";
  return [...new Set([...Object.keys(before), ...Object.keys(after)])]
    .map((label) => ({
      label,
      oldText: json(before, label),
      newText: json(after, label),
    }))
    .filter(({ oldText, newText }) => oldText !== newText);
}

const otherOfEntry = (entry: WithOther<LorebookEntry>): Fields => ({
  extensions: withoutKeys(entry.extensions ?? {}, ENTRY_KEYS),
  ...entry.other,
});

/** What changed of an entry that isn't one of its texts; null when nothing did. */
function entryChanged(
  oldEntry: LorebookEntry,
  newEntry: LorebookEntry,
): Pick<EntryDiff, "flags" | "other"> | null {
  const flags = changedFlags(oldEntry, newEntry);
  const other = changedJson(otherOfEntry(oldEntry), otherOfEntry(newEntry));
  if (
    flags.length > 0 ||
    other.length > 0 ||
    (oldEntry.content ?? "") !== (newEntry.content ?? "") ||
    (oldEntry.name ?? "") !== (newEntry.name ?? "") ||
    (oldEntry.comment ?? "") !== (newEntry.comment ?? "") ||
    !arraysEqual(oldEntry.keys, newEntry.keys) ||
    !arraysEqual(oldEntry.secondaryKeys, newEntry.secondaryKeys)
  ) {
    return { flags, other };
  }
  return null;
}

function uniqueIdMap(
  entries: readonly LorebookEntry[],
): Map<string, LorebookEntry> | null {
  const map = new Map<string, LorebookEntry>();
  for (const entry of entries) {
    if (entry.id === null || entry.id === undefined || entry.id === "") {
      return null;
    }
    const id = String(entry.id);
    if (map.has(id)) {
      return null;
    }
    map.set(id, entry);
  }
  return map;
}

/**
 * Compute differences between two lorebook versions.
 * Entries are matched by `id` when every entry in both versions has a unique id;
 * otherwise they are matched by position. Unchanged entries are omitted.
 */
export function diffLorebooks(
  oldVersion: LorebookVersion,
  newVersion: LorebookVersion,
): LorebookDiffResult {
  const oldBook = oldVersion.lorebook;
  const newBook = newVersion.lorebook;

  const bookFields: BookFieldChange[] = [];
  const textChecks: [string, string, string][] = [
    ["Name", oldBook?.name ?? "", newBook?.name ?? ""],
    ["Description", oldBook?.description ?? "", newBook?.description ?? ""],
    ["Scan depth", formatFlag(oldBook?.scanDepth), formatFlag(newBook?.scanDepth)],
    [
      "Token budget",
      formatFlag(oldBook?.tokenBudget),
      formatFlag(newBook?.tokenBudget),
    ],
    [
      "Recursive scanning",
      formatFlag(oldBook?.recursiveScanning),
      formatFlag(newBook?.recursiveScanning),
    ],
  ];
  for (const [label, oldText, newText] of textChecks) {
    if (oldText !== newText) {
      bookFields.push({ label, oldText, newText });
    }
  }

  const otherOf = (
    book: WithOther<NonNullable<typeof oldBook>> | undefined,
  ): Fields => ({
    extensions: book?.extensions ?? {},
    ...book?.other,
  });
  bookFields.push(...changedJson(otherOf(oldBook), otherOf(newBook)));

  const oldEntries = oldBook?.entries ?? [];
  const newEntries = newBook?.entries ?? [];
  const oldMap = uniqueIdMap(oldEntries);
  const newMap = uniqueIdMap(newEntries);
  const entries: EntryDiff[] = [];

  if (oldMap && newMap) {
    for (let i = 0; i < oldEntries.length; i++) {
      const oldEntry = oldEntries[i];
      if (!oldEntry) {
        continue;
      }
      const id = String(oldEntry.id);
      const newEntry = newMap.get(id);
      if (!newEntry) {
        entries.push({
          key: `id:${id}`,
          status: "removed",
          title: entryTitle(oldEntry, i),
          oldEntry,
          flags: [],
          other: [],
        });
      } else {
        const changed = entryChanged(oldEntry, newEntry);
        if (changed !== null) {
          entries.push({
            key: `id:${id}`,
            status: "changed",
            title: entryTitle(newEntry, i),
            oldEntry,
            newEntry,
            ...changed,
          });
        }
      }
    }
    for (let i = 0; i < newEntries.length; i++) {
      const newEntry = newEntries[i];
      if (!newEntry) {
        continue;
      }
      const id = String(newEntry.id);
      if (!oldMap.has(id)) {
        entries.push({
          key: `id:${id}`,
          status: "added",
          title: entryTitle(newEntry, i),
          newEntry,
          flags: [],
          other: [],
        });
      }
    }
    const both = (map: typeof oldMap, other: typeof oldMap) =>
      [...map.keys()].filter((id) => other.has(id));
    const reordered = !arraysEqual(both(oldMap, newMap), both(newMap, oldMap));
    return { matchedBy: "id", reordered, bookFields, entries };
  }

  const max = Math.max(oldEntries.length, newEntries.length);
  for (let i = 0; i < max; i++) {
    const oldEntry = oldEntries[i];
    const newEntry = newEntries[i];
    if (!oldEntry && newEntry) {
      entries.push({
        key: `pos:${i}`,
        status: "added",
        title: entryTitle(newEntry, i),
        newEntry,
        flags: [],
        other: [],
      });
    } else if (oldEntry && !newEntry) {
      entries.push({
        key: `pos:${i}`,
        status: "removed",
        title: entryTitle(oldEntry, i),
        oldEntry,
        flags: [],
        other: [],
      });
    } else if (oldEntry && newEntry) {
      const changed = entryChanged(oldEntry, newEntry);
      if (changed !== null) {
        entries.push({
          key: `pos:${i}`,
          status: "changed",
          title: entryTitle(newEntry, i),
          oldEntry,
          newEntry,
          ...changed,
        });
      }
    }
  }
  return { matchedBy: "position", reordered: false, bookFields, entries };
}

export const hasDifferences = (diff: LorebookDiffResult): boolean =>
  diff.reordered || diff.bookFields.length > 0 || diff.entries.length > 0;

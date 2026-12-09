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
}

export interface LorebookDiffResult {
  matchedBy: "id" | "position";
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
];

function changedFlags(oldEntry: LorebookEntry, newEntry: LorebookEntry): FlagChange[] {
  const changes: FlagChange[] = [];
  for (const [field, label] of FLAG_SPECS) {
    const before = oldEntry[field];
    const after = newEntry[field];
    if ((before ?? null) !== (after ?? null)) {
      changes.push({
        label,
        before: formatFlag(before as boolean | number | string | null | undefined),
        after: formatFlag(after as boolean | number | string | null | undefined),
      });
    }
  }
  return changes;
}

function entryChanged(
  oldEntry: LorebookEntry,
  newEntry: LorebookEntry,
): FlagChange[] | null {
  const flags = changedFlags(oldEntry, newEntry);
  if (
    flags.length > 0 ||
    (oldEntry.content ?? "") !== (newEntry.content ?? "") ||
    (oldEntry.name ?? "") !== (newEntry.name ?? "") ||
    (oldEntry.comment ?? "") !== (newEntry.comment ?? "") ||
    !arraysEqual(oldEntry.keys, newEntry.keys) ||
    !arraysEqual(oldEntry.secondaryKeys, newEntry.secondaryKeys)
  ) {
    return flags;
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
        });
      } else {
        const flags = entryChanged(oldEntry, newEntry);
        if (flags !== null) {
          entries.push({
            key: `id:${id}`,
            status: "changed",
            title: entryTitle(newEntry, i),
            oldEntry,
            newEntry,
            flags,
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
        });
      }
    }
    return { matchedBy: "id", bookFields, entries };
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
      });
    } else if (oldEntry && !newEntry) {
      entries.push({
        key: `pos:${i}`,
        status: "removed",
        title: entryTitle(oldEntry, i),
        oldEntry,
        flags: [],
      });
    } else if (oldEntry && newEntry) {
      const flags = entryChanged(oldEntry, newEntry);
      if (flags !== null) {
        entries.push({
          key: `pos:${i}`,
          status: "changed",
          title: entryTitle(newEntry, i),
          oldEntry,
          newEntry,
          flags,
        });
      }
    }
  }
  return { matchedBy: "position", bookFields, entries };
}

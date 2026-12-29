/**
 * What changed between two states of a text, line by line where they have
 * the same lines: so the cursor keeps its place when a text being edited is
 * changed from outside the field.
 */
export interface TextChange {
  from: number;
  to: number;
  insert: string;
}

function changeOf(before: string, after: string, offset: number): TextChange[] {
  if (before === after) {
    return [];
  }
  const most = Math.min(before.length, after.length);
  let start = 0;
  while (start < most && before[start] === after[start]) {
    start++;
  }
  let end = 0;
  while (
    end < most - start &&
    before[before.length - 1 - end] === after[after.length - 1 - end]
  ) {
    end++;
  }
  return [
    {
      from: offset + start,
      to: offset + before.length - end,
      insert: after.slice(start, after.length - end),
    },
  ];
}

export function textChanges(before: string, after: string): TextChange[] {
  const old = before.split("\n");
  const now = after.split("\n");
  if (old.length !== now.length) {
    return changeOf(before, after, 0);
  }
  let offset = 0;
  return old.flatMap((line, i) => {
    const changes = changeOf(line, now[i] ?? "", offset);
    offset += line.length + 1;
    return changes;
  });
}

/** Where a place in the text is after the changes. */
export function placeAfter(changes: readonly TextChange[], place: number): number {
  let moved = 0;
  for (const { from, to, insert } of changes) {
    if (place < to) {
      return moved + Math.min(place, from + insert.length);
    }
    moved += insert.length - (to - from);
  }
  return moved + place;
}

/**
 * Make a change of the page's texts, and give the plain field being typed in
 * its cursor back if its text was among them: a browser puts it at the end.
 * `change` must have drawn the page when it returns.
 */
export function keepingCursor(change: () => void): void {
  const field = document.activeElement;
  if (!(field instanceof HTMLTextAreaElement)) {
    change();
    return;
  }
  const { value, selectionStart, selectionEnd, selectionDirection, scrollTop } = field;
  change();
  if (field.isConnected && field.value !== value) {
    const changes = textChanges(value, field.value);
    field.setSelectionRange(
      placeAfter(changes, selectionStart),
      placeAfter(changes, selectionEnd),
      selectionDirection,
    );
    field.scrollTop = scrollTop;
  }
}

import { Button } from "@/components/ui/button";
import {
  type EntryDraft,
  type EntryFields,
  entryFields,
  withFields,
} from "./bookEditing";
import { alsoSet } from "./cardBooks";
import { type Arrival, type EntryActions, ShortField, useArrival } from "./EntryForm";
import { KeysField } from "./KeysField";
import { TextEdit } from "./TextEdit";

const BUTTON = {
  type: "button",
  variant: "outline",
  className: "h-10 border-control-border px-2.5 md:h-[26px] md:text-xs",
} as const;

/** What is edited most of an entry; the rest is kept, and named in a line. */
export function ShortEntryForm({
  entry,
  actions,
  arrival,
  onArrived,
  onSettings,
}: {
  entry: EntryDraft;
  actions: EntryActions;
  arrival: Arrival | null;
  onArrived(): void;
  /** to the rest of the entry, in the lorebook editor */
  onSettings(): void;
}) {
  const { key } = entry;
  const fields = entryFields(entry);
  const set = (part: Partial<EntryFields>) =>
    actions.change(key, (now) => withFields(now, part));
  const form = useArrival(arrival, onArrived);
  const also = alsoSet(entry);
  return (
    <div
      ref={form}
      // the margins: focused, nothing hides under the bar
      className="flex min-w-0 flex-col gap-4 px-2 pt-1.5 pb-4 text-sm sm:pl-6 [&_button]:scroll-mt-28 [&_input]:scroll-mt-28"
    >
      <div data-name>
        <ShortField
          label="Name"
          value={fields.name}
          onChange={(event) => set({ name: event.target.value })}
        />
      </div>
      {fields.constant ? (
        <p className="text-muted-foreground text-xs">
          This entry is always active, whatever its keys.
        </p>
      ) : (
        <KeysField
          id={`short-entry-${key}-keys`}
          label="Keys"
          value={fields.keys}
          onChange={(keys) => set({ keys })}
        />
      )}
      <TextEdit
        label="Content"
        value={fields.content}
        onChange={(content) => set({ content })}
        height="short"
      />
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
        {also ? (
          <p className="wrap-anywhere min-w-0 text-muted-foreground text-xs">{also}</p>
        ) : null}
        <Button {...BUTTON} onClick={onSettings}>
          All settings…
        </Button>
      </div>
      <Button
        {...BUTTON}
        className={`${BUTTON.className} self-start text-destructive hover:text-destructive`}
        onClick={() => actions.remove(key)}
      >
        Remove
      </Button>
    </div>
  );
}

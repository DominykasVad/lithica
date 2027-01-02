import { ChevronRight } from "lucide-react";
import {
  type ComponentProps,
  type ReactNode,
  useEffect,
  useId,
  useRef,
  useState,
} from "react";
import { Select } from "@/components/Select";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import {
  AT_DEPTH,
  type EntryDraft,
  type EntryFields,
  entryFields,
  entryOtherNames,
  entryOtherText,
  isProbabilityOff,
  KEPT_POSITIONS,
  numberProblems,
  OTHER,
  POSITIONS,
  ROLES,
  SECONDARY_LOGIC,
  withEntryOther,
  withFields,
} from "./bookEditing";
import { FIELD } from "./EditDetails";
import { OtherSection } from "./EditOther";
import { KeysField } from "./KeysField";
import { TextEdit } from "./TextEdit";

type Options = readonly (readonly [string, string])[];

const NOTE = "text-muted-foreground text-xs";

/** A choice; a value that can't be chosen is shown while it is the entry's. */
function Choice({
  label,
  value,
  options,
  kept = [],
  onChange,
}: {
  label: string;
  value: string;
  options: Options;
  /** values shown by name, but not offered */
  kept?: Options;
  onChange(value: string): void;
}) {
  const id = useId();
  const other =
    kept.find(([one]) => one === value) ?? (value === OTHER ? [OTHER, "Other"] : null);
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <label htmlFor={id} className="font-semibold text-sm">
        {label}
      </label>
      <Select
        id={id}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className="h-10 text-base md:h-8 md:text-sm"
      >
        {other ? <option value={other[0]}>{other[1]}</option> : null}
        {options.map(([one, name]) => (
          <option key={one} value={one}>
            {name}
          </option>
        ))}
      </Select>
    </div>
  );
}

/** A short text or a number, with what is wrong with it. */
export function ShortField({
  label,
  problem,
  note,
  ...input
}: {
  label: string;
  problem?: string | null;
  note?: ReactNode;
} & Omit<ComponentProps<"input">, "id" | "className">) {
  const id = useId();
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <label htmlFor={id} className="font-semibold text-sm">
        {label}
      </label>
      <input
        id={id}
        type="text"
        autoComplete="off"
        aria-invalid={problem ? true : undefined}
        aria-describedby={problem || note ? `${id}-note` : undefined}
        className={FIELD}
        {...input}
      />
      {problem || note ? (
        <p id={`${id}-note`} className={problem ? "text-destructive text-xs" : NOTE}>
          {problem ?? note}
        </p>
      ) : null}
    </div>
  );
}

export function SwitchField({
  label,
  checked,
  onChange,
}: {
  label: string;
  checked: boolean;
  onChange(checked: boolean): void;
}) {
  const id = useId();
  return (
    <div className="flex min-h-10 items-center gap-2 md:min-h-8">
      <Switch id={id} checked={checked} onCheckedChange={onChange} />
      <Label htmlFor={id} className="min-h-10 md:min-h-0">
        {label}
      </Label>
    </div>
  );
}

function Folded({
  title,
  open,
  children,
}: {
  title: string;
  open: boolean;
  children: ReactNode;
}) {
  // only as it is drawn first: then it is the user's to fold
  const [first] = useState(open);
  return (
    <details open={first} className="group min-w-0">
      <summary className="flex min-h-10 cursor-pointer items-center gap-1 font-semibold text-sm focus-visible:outline-2 focus-visible:outline-ring md:min-h-7">
        <ChevronRight
          aria-hidden
          className="size-3.5 text-muted-foreground group-open:rotate-90"
        />
        {title}
      </summary>
      <div className="flex min-w-0 flex-col gap-3 pt-2">{children}</div>
    </details>
  );
}

const isSet = (number: string) => number !== "" && number !== "0";

/**
 * Whether any of the less common settings does something. Regular expressions
 * don't count: SillyTavern's exports have them on in every entry.
 */
const hasMore = (fields: EntryFields) =>
  [fields.sticky, fields.cooldown, fields.delay].some(isSet) ||
  fields.group !== "" ||
  fields.groupWeight !== "100" ||
  fields.caseSensitive !== "";

const GRID = "grid grid-cols-[repeat(auto-fill,minmax(min(100%,9.5rem),1fr))] gap-3";

/** What brought the form up: where the focus goes. */
export type Arrival = "opened" | "added" | "problem";

export interface EntryActions {
  /** Change the entry that has this key. */
  change(key: number, change: (entry: EntryDraft) => EntryDraft): void;
  duplicate(key: number): void;
  move(key: number, by: -1 | 1): void;
  remove(key: number): void;
}

/** Brings an entry's form, this element, into view and the focus into it, as it comes up. */
export function useArrival(arrival: Arrival | null, onArrived: () => void) {
  const form = useRef<HTMLDivElement>(null);
  // once, as it comes up
  // biome-ignore lint/correctness/useExhaustiveDependencies: it follows the arrival only
  useEffect(() => {
    const node = form.current;
    if (!arrival || !node) {
      return;
    }
    onArrived();
    if (arrival === "opened") {
      // the one closed above it may have pulled it out of view
      const row = node.closest("[data-entry]") ?? node;
      const { top } = row.getBoundingClientRect();
      if (top < 0 || top > window.innerHeight - 80) {
        row.scrollIntoView?.({ block: "start" });
      }
      return;
    }
    const field = node.querySelector<HTMLElement>(
      arrival === "added" ? "[data-name] input" : "[aria-invalid=true]",
    );
    field?.focus({ preventScroll: true });
    (field ?? node).scrollIntoView?.({ block: "center" });
  }, [arrival]);
  return form;
}

/**
 * The buttons that move something up and down a list: the focus stays on the
 * one pressed, or goes to the other one at the end of the list.
 */
export function useMoveButtons(onMove: (by: -1 | 1) => void) {
  // moving the row in the page takes the focus from the button
  const moved = useRef<-1 | 1 | null>(null);
  const up = useRef<HTMLButtonElement>(null);
  const down = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (moved.current !== null) {
      const [same, other] = moved.current < 0 ? [up, down] : [down, up];
      moved.current = null;
      (same.current?.disabled ? other : same).current?.focus();
    }
  });
  return {
    up,
    down,
    move: (by: -1 | 1) => {
      moved.current = by;
      onMove(by);
    },
  };
}

/** Every setting of one entry. */
export function EntryForm({
  entry,
  actions,
  canMoveUp,
  canMoveDown,
  filtered,
  arrival,
  onArrived,
}: {
  entry: EntryDraft;
  actions: EntryActions;
  canMoveUp: boolean;
  canMoveDown: boolean;
  /** the list leaves entries out: there is no telling where one would move */
  filtered: boolean;
  arrival: Arrival | null;
  onArrived(): void;
}) {
  const { key } = entry;
  const id = useId();
  const fields = entryFields(entry);
  const problems = numberProblems(entry);
  const set = (part: Partial<EntryFields>) =>
    actions.change(key, (now) => withFields(now, part));
  const number = (
    name: "order" | "depth" | "sticky" | "cooldown" | "delay" | "groupWeight",
    label: string,
    note?: string,
  ) => (
    <ShortField
      label={label}
      inputMode={name === "order" ? "text" : "numeric"}
      value={fields[name]}
      problem={problems[name]}
      note={note}
      onChange={(event) => set({ [name]: event.target.value })}
    />
  );

  const form = useArrival(arrival, onArrived);

  const { up, down, move } = useMoveButtons((by) => actions.move(key, by));

  const otherNames = entryOtherNames(entry);
  const button = {
    type: "button",
    variant: "outline",
    className: "h-10 border-control-border px-2.5 md:h-[26px] md:text-xs",
  } as const;
  return (
    <div
      ref={form}
      // the margins: focused, nothing hides under the bar
      className="flex min-w-0 flex-col gap-4 px-2 pt-1.5 pb-4 text-sm sm:pl-6 [&_button]:scroll-mt-28 [&_input]:scroll-mt-28"
    >
      <div className="flex flex-col gap-1">
        <div className="flex flex-wrap gap-1.5">
          <Button {...button} onClick={() => actions.duplicate(key)}>
            Duplicate
          </Button>
          <Button
            {...button}
            ref={up}
            disabled={filtered || !canMoveUp}
            onClick={() => move(-1)}
          >
            Move up
          </Button>
          <Button
            {...button}
            ref={down}
            disabled={filtered || !canMoveDown}
            onClick={() => move(1)}
          >
            Move down
          </Button>
          <Button
            {...button}
            className={`${button.className} text-destructive hover:text-destructive`}
            onClick={() => actions.remove(key)}
          >
            Remove
          </Button>
        </div>
        {filtered ? (
          <p className={NOTE}>Entries can be moved while all of them are shown.</p>
        ) : null}
      </div>
      <div
        data-name
        className="grid gap-3 md:grid-cols-[minmax(0,1fr)_minmax(0,12rem)]"
      >
        <ShortField
          label="Name"
          value={fields.name}
          onChange={(event) => set({ name: event.target.value })}
        />
        <Choice
          label="Active"
          value={fields.constant ? "always" : "keys"}
          options={[
            ["keys", "By keywords"],
            ["always", "Always"],
          ]}
          onChange={(value) => set({ constant: value === "always" })}
        />
      </div>
      <KeysField
        id={`${id}-keys`}
        label="Keys"
        value={fields.keys}
        onChange={(keys) => set({ keys })}
      />
      <div className="grid gap-3 md:grid-cols-[minmax(0,1fr)_minmax(0,12rem)]">
        <KeysField
          id={`${id}-secondary`}
          label="Secondary keys"
          value={fields.secondaryKeys}
          onChange={(secondaryKeys) => set({ secondaryKeys })}
        />
        <Choice
          label="Use of secondary keys"
          value={fields.secondaryLogic}
          options={SECONDARY_LOGIC}
          onChange={(secondaryLogic) => set({ secondaryLogic })}
        />
      </div>
      <TextEdit
        label="Content"
        value={fields.content}
        onChange={(content) => set({ content })}
        height="short"
      />
      <div className={GRID}>
        <Choice
          label="Position"
          value={fields.position}
          options={POSITIONS}
          kept={KEPT_POSITIONS}
          onChange={(position) => set({ position })}
        />
        {fields.position === AT_DEPTH ? (
          <>
            {number("depth", "Depth")}
            <Choice
              label="Role"
              value={fields.role}
              options={ROLES}
              onChange={(role) => set({ role })}
            />
          </>
        ) : null}
        {number("order", "Order")}
        <ShortField
          label="Probability %"
          inputMode="numeric"
          value={fields.probability}
          problem={problems.probability}
          note={isProbabilityOff(entry) ? "not used" : undefined}
          onChange={(event) => set({ probability: event.target.value })}
        />
      </div>
      <Folded title="More settings" open={hasMore(fields)}>
        <div className={GRID}>
          {number("sticky", "Sticky", "messages")}
          {number("cooldown", "Cooldown", "messages")}
          {number("delay", "Delay", "messages")}
          <ShortField
            label="Group"
            value={fields.group}
            onChange={(event) => set({ group: event.target.value })}
          />
          {number("groupWeight", "Group weight")}
          <Choice
            label="Case sensitive"
            value={fields.caseSensitive}
            options={[
              ["", "Default"],
              ["yes", "Yes"],
              ["no", "No"],
            ]}
            onChange={(value) =>
              set({ caseSensitive: value as EntryFields["caseSensitive"] })
            }
          />
        </div>
        <SwitchField
          label="Regular expressions"
          checked={fields.regex}
          onChange={(regex) => set({ regex })}
        />
      </Folded>
      {otherNames.length > 0 ? (
        <Folded
          title="Other data"
          open={[...entry.other.values()].some((one) => one.problem !== null)}
        >
          {otherNames.map((name) => (
            <OtherSection
              key={name}
              name={name}
              own={{ text: entryOtherText(entry, name), links: false }}
              notes={
                name === "extensions"
                  ? "Other programs read this. The settings in the form above are not repeated here."
                  : "Other programs read this. A wrong value can break the entry there."
              }
              edit={entry.other.get(name)}
              onChange={(field, text) =>
                actions.change(key, (now) => withEntryOther(now, field, text))
              }
            />
          ))}
        </Folded>
      ) : null}
    </div>
  );
}

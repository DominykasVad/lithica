import { useId, useState } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import {
  addGreeting,
  type Greeting,
  type GreetingGroup,
  moveGreeting,
} from "./editing";
import { greetingName, groupGreetingName } from "./greetings";
import { TextEdit } from "./TextEdit";

export type GreetingLists = Record<GreetingGroup, Greeting[]>;

const NAMES = { greetings: greetingName, groupGreetings: groupGreetingName } as const;

const BUTTON = "h-10 border-control-border px-2.5 md:h-[26px] md:text-xs";

/** The greetings by name beside the text of one; they move within their own group. */
export function EditGreetings({
  lists,
  onChange,
  selected,
  onSelect,
  savedAsV3,
}: {
  lists: GreetingLists;
  onChange(part: Partial<GreetingLists>): void;
  /** the key of the greeting shown; the first one unless there is such */
  selected: number | null;
  onSelect(key: number | null): void;
  /** a group-only greeting makes the card a V3 one */
  savedAsV3: boolean;
}) {
  const id = useId();
  // the greeting just added starts with the focus in its text
  const [added, setAdded] = useState<number | null>(null);
  const group: GreetingGroup = lists.groupGreetings.some((one) => one.key === selected)
    ? "groupGreetings"
    : lists.greetings.length > 0
      ? "greetings"
      : "groupGreetings";
  const list = lists[group];
  const at = Math.max(
    0,
    list.findIndex((one) => one.key === selected),
  );
  const shown = list[at];

  const add = (to: GreetingGroup) => {
    const keys = [...lists.greetings, ...lists.groupGreetings].map((one) => one.key);
    const key = Math.max(-1, ...keys) + 1;
    onChange({ [to]: addGreeting(lists[to], key) });
    setAdded(key);
    onSelect(key);
  };
  const move = (by: -1 | 1) => {
    onChange({ [group]: moveGreeting(list, at, by) });
    onSelect(shown?.key ?? null);
  };
  const remove = () => {
    const rest = list.filter((_, i) => i !== at);
    onChange({ [group]: rest });
    onSelect((rest[at] ?? rest.at(-1))?.key ?? null);
  };

  const names = (of: GreetingGroup) => (
    <ul className="flex flex-col gap-0.5">
      {lists[of].map((one, i) => (
        <li key={one.key}>
          <button
            type="button"
            aria-current={one === shown ? "true" : undefined}
            onClick={() => onSelect(one.key)}
            className={cn(
              "flex min-h-10 w-full items-center justify-between gap-2 rounded-md px-2 text-left text-sm outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring md:min-h-7 md:text-xs",
              one === shown && "bg-accent font-semibold text-accent-foreground",
            )}
          >
            {NAMES[of](i)}
            {one.text.trim() ? null : (
              <span className="font-normal text-muted-foreground">empty</span>
            )}
          </button>
        </li>
      ))}
    </ul>
  );

  return (
    <div className="grid gap-4 lg:grid-cols-[200px_minmax(0,1fr)]">
      <nav aria-label="Greetings" className="flex min-w-0 flex-col gap-2">
        {names("greetings")}
        {lists.groupGreetings.length > 0 ? (
          <section aria-labelledby={`${id}-group`} className="flex flex-col gap-1">
            <h3 id={`${id}-group`} className="px-2 text-muted-foreground text-xs">
              Only in group chats
            </h3>
            {names("groupGreetings")}
          </section>
        ) : null}
        <div className="flex flex-wrap gap-1.5">
          <Button
            type="button"
            variant="outline"
            className={BUTTON}
            onClick={() => add("greetings")}
          >
            Add greeting
          </Button>
          <Button
            type="button"
            variant="outline"
            className={BUTTON}
            onClick={() => add("groupGreetings")}
          >
            Add group-only
          </Button>
        </div>
        {savedAsV3 ? (
          <p role="status" className="px-2 text-muted-foreground text-xs">
            This card is saved as V3.
          </p>
        ) : null}
      </nav>
      {shown ? (
        <TextEdit
          key={shown.key}
          label={NAMES[group](at)}
          value={shown.text}
          focus={shown.key === added}
          onChange={(text) =>
            onChange({
              [group]: list.map((one, i) => (i === at ? { ...one, text } : one)),
            })
          }
          action={
            <span className="flex flex-wrap gap-1.5">
              <Button
                type="button"
                variant="outline"
                className={BUTTON}
                disabled={at === 0}
                onClick={() => move(-1)}
              >
                Move up
              </Button>
              <Button
                type="button"
                variant="outline"
                className={BUTTON}
                disabled={at === list.length - 1}
                onClick={() => move(1)}
              >
                Move down
              </Button>
              <Button
                type="button"
                variant="outline"
                className={BUTTON}
                onClick={remove}
              >
                Remove
              </Button>
            </span>
          }
        />
      ) : (
        <p className="text-muted-foreground">This card has no greetings.</p>
      )}
    </div>
  );
}

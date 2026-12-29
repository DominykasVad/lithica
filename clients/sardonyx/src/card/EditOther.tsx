import { useEffect, useId, useMemo, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { LargeEditor, useLargeEditor } from "@/editor/LargeEditor";
import {
  NOTE_ELSEWHERE,
  type OtherEdit,
  otherField,
  otherNames,
  READ_ONLY_FIELD,
} from "./editing";

const BOX =
  "max-h-[60vh] w-full min-w-0 overflow-auto whitespace-pre rounded-md border px-2.5 py-2 font-mono text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring";

type OnChange = (name: string, text: string) => void;

/** One field: shown as it is, and edited once unlocked, until the tab is left. */
function OtherSection({
  card,
  name,
  edit,
  onChange,
}: {
  card: Record<string, unknown>;
  name: string;
  /** what was typed, if anything */
  edit: OtherEdit | undefined;
  onChange: OnChange;
}) {
  const id = useId();
  const [unlocked, setUnlocked] = useState(false);
  const area = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (unlocked) {
      area.current?.focus();
    }
  }, [unlocked]);
  const own = useMemo(() => otherField(card, name), [card, name]);
  const { shown, onBlur, large } = useLargeEditor(edit?.text ?? own.text);
  const fixed = name === READ_ONLY_FIELD;
  const notes = [
    fixed
      ? "Export finds the file\u2019s pictures by their place in this list."
      : "Other programs read this. A wrong value can break the card there.",
    ...(name === "extensions" ? [NOTE_ELSEWHERE] : []),
    ...(own.links ? ["One link per line."] : []),
  ];
  const problem = edit?.problem;
  const change = (text: string) => onChange(name, text);
  return (
    <section aria-labelledby={`${id}-name`} className="flex min-w-0 flex-col gap-1.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-1">
          <h3 id={`${id}-name`} className="wrap-anywhere min-w-0 font-semibold text-sm">
            {name}
          </h3>
          {unlocked && !own.links ? (
            <LargeEditor
              {...large}
              name={name}
              kind="json"
              problem={problem}
              onChange={change}
            />
          ) : null}
        </div>
        {fixed || unlocked ? null : (
          <Button
            type="button"
            variant="outline"
            aria-describedby={`${id}-name`}
            className="h-10 border-control-border px-2.5 md:h-[26px] md:text-xs"
            onClick={() => setUnlocked(true)}
          >
            Unlock editing
          </Button>
        )}
      </div>
      <p id={`${id}-notes`} className="text-muted-foreground text-xs">
        {notes.join(" ")}
      </p>
      {unlocked ? (
        <textarea
          ref={area}
          value={shown}
          onBlur={onBlur}
          onChange={(event) => change(event.target.value)}
          rows={Math.min(24, Math.max(3, shown.split("\n").length + 1))}
          wrap="off"
          spellCheck={false}
          autoCapitalize="off"
          aria-labelledby={`${id}-name`}
          aria-describedby={`${id}-notes${problem ? ` ${id}-problem` : ""}`}
          aria-invalid={problem ? true : undefined}
          className={`${BOX} resize-y border-control-border bg-card text-base md:text-xs`}
        />
      ) : (
        <pre
          // biome-ignore lint/a11y/noNoninteractiveTabindex: scrolled with the keyboard
          tabIndex={0}
          className={`${BOX} border-border text-xs`}
        >
          {shown || <span className="text-muted-foreground">empty</span>}
        </pre>
      )}
      {problem ? (
        <p id={`${id}-problem`} className="text-destructive text-xs">
          {problem}
        </p>
      ) : null}
    </section>
  );
}

/** The fields of the raw card that no other tab shows, each locked at first. */
export function EditOther({
  card,
  edits,
  onChange,
}: {
  card: Record<string, unknown>;
  edits: ReadonlyMap<string, OtherEdit>;
  onChange: OnChange;
}) {
  const names = otherNames(card, edits);
  return names.length === 0 ? (
    <p className="text-muted-foreground">This card has no other data.</p>
  ) : (
    <div className="flex flex-col gap-6">
      {names.map((name) => (
        <OtherSection
          key={name}
          card={card}
          name={name}
          edit={edits.get(name)}
          onChange={onChange}
        />
      ))}
    </div>
  );
}

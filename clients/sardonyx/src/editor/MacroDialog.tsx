import { X } from "lucide-react";
import { useId, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { FIXED_MACROS, macroText, useOwnMacros, withMacro } from "./macros";

const BUTTON = "h-10 md:h-8";

/** The list as it is edited: nothing is kept before "Save". */
function MacroList({ onClose }: { onClose(): void }) {
  const id = useId();
  const [own, setOwn] = useOwnMacros();
  const [names, setNames] = useState<readonly string[]>(own);
  const [typed, setTyped] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const field = useRef<HTMLInputElement>(null);

  /** Adds what was typed; null when there is no room for it. */
  const add = () => {
    const next = withMacro(names, typed);
    setProblem(next.problem);
    if (next.problem) {
      field.current?.focus();
      return null;
    }
    setNames(next.names);
    setTyped("");
    return next.names;
  };
  const remove = (name: string) => {
    setNames(names.filter((one) => one !== name));
    setProblem(null);
    // its button is gone
    field.current?.focus();
  };

  return (
    <form
      className="flex min-w-0 flex-col gap-3"
      onSubmit={(event) => {
        event.preventDefault();
        // a React event also reaches the forms this dialog is opened from
        event.stopPropagation();
        add();
      }}
    >
      <div className="flex min-w-0 flex-col gap-1.5">
        <label htmlFor={`${id}-name`} className="font-semibold text-sm">
          Add a macro
        </label>
        <input
          ref={field}
          id={`${id}-name`}
          type="text"
          autoComplete="off"
          autoCapitalize="off"
          autoCorrect="off"
          spellCheck={false}
          enterKeyHint="done"
          value={typed}
          aria-describedby={problem ? `${id}-problem` : undefined}
          onChange={(event) => {
            setTyped(event.target.value);
            setProblem(null);
          }}
          onKeyDown={(event) => {
            const last = names.at(-1);
            if (event.key === "Backspace" && typed === "" && last !== undefined) {
              event.preventDefault();
              remove(last);
            }
          }}
          className="h-10 w-full min-w-0 rounded-md border border-control-border bg-card px-2.5 text-base text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring md:h-8 md:text-sm"
        />
        <p
          id={`${id}-problem`}
          role="alert"
          className="text-destructive text-sm empty:hidden"
        >
          {problem}
        </p>
      </div>
      {names.length > 0 ? (
        <ul aria-label="Your macros" className="flex min-w-0 flex-wrap gap-1.5">
          {names.map((name) => (
            <li
              key={name}
              className="flex min-w-0 max-w-full items-center rounded-md bg-macro pl-2 text-macro-foreground"
            >
              <span className="wrap-anywhere min-w-0 font-mono text-sm">
                {macroText(name)}
              </span>
              <button
                type="button"
                aria-label={`Remove ${macroText(name)}`}
                onClick={() => remove(name)}
                className="inline-flex size-10 shrink-0 items-center justify-center rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring md:size-7"
              >
                <X aria-hidden className="size-3.5" />
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-muted-foreground text-sm">None yet.</p>
      )}
      <div className="flex flex-wrap justify-end gap-2">
        <Button type="button" variant="outline" className={BUTTON} onClick={onClose}>
          Cancel
        </Button>
        <Button
          type="button"
          className={BUTTON}
          onClick={() => {
            const all = add();
            if (all) {
              setOwn(all);
              onClose();
            }
          }}
        >
          Save
        </Button>
      </div>
    </form>
  );
}

/** A button that opens the list of one's own macros. */
export function MacroDialog({
  label,
  className,
}: {
  label: string;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button type="button" variant="outline" className={className}>
          {label}
        </Button>
      </DialogTrigger>
      <DialogContent
        showCloseButton={false}
        className="max-h-[calc(100dvh-2rem)] overflow-y-auto p-4 md:p-6"
      >
        <DialogTitle>Your macros</DialogTitle>
        <DialogDescription>
          Offered in the large editor, beside{" "}
          {FIXED_MACROS.map(macroText).join(" and ")}. Enter adds a name.
        </DialogDescription>
        <MacroList onClose={() => setOpen(false)} />
      </DialogContent>
    </Dialog>
  );
}

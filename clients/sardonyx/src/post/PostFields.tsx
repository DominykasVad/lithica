import { type ReactNode, useId } from "react";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Switch } from "@/components/ui/switch";
import { CompletionInput } from "@/search/CompletionInput";
import type { Draft, EditField, Safety } from "./edit";

const SAFETIES = ["safe", "sketchy", "unsafe"] as const;
export const SAFETY_LABELS = {
  safe: "Safe",
  sketchy: "Sketchy",
  unsafe: "Unsafe",
} as const;

/** The fields of a post, those this user may change. */
export function PostFields({
  draft,
  onChange,
  fields,
  canCreateTags,
  tagsNote,
  sourceNote,
}: {
  draft: Draft;
  onChange(part: Partial<Draft>): void;
  fields: readonly EditField[];
  canCreateTags: boolean;
  /** shown below the tags */
  tagsNote?: ReactNode;
  /** shown below the source */
  sourceNote?: ReactNode;
}) {
  const id = useId();
  return (
    <>
      {fields.includes("tags") ? (
        <div className="flex flex-col gap-1.5">
          <label htmlFor={`${id}-tags`} className="font-semibold text-sm">
            Tags{" "}
            <span className="font-normal text-muted-foreground">
              (separated by spaces)
            </span>
          </label>
          <CompletionInput
            id={`${id}-tags`}
            mode="names"
            multiline
            value={draft.tags}
            onChange={(tags) => onChange({ tags })}
            inputClassName="rounded-md px-2.5 py-2 text-base md:text-xs"
          />
          {canCreateTags ? null : (
            <p className="text-muted-foreground text-xs">
              Your rank cannot create tags here: use tags the site has.
            </p>
          )}
          {tagsNote}
        </div>
      ) : null}
      {fields.includes("safety") ? (
        <fieldset className="flex flex-col gap-2">
          <legend className="mb-1.5 font-semibold text-sm">Safety</legend>
          <RadioGroup
            value={draft.safety}
            onValueChange={(value) => onChange({ safety: value as Safety })}
            className="flex flex-wrap gap-x-3 gap-y-1"
          >
            {SAFETIES.map((one) => (
              <div key={one} className="flex min-h-10 items-center gap-2 md:min-h-0">
                <RadioGroupItem id={`${id}-${one}`} value={one} />
                <Label htmlFor={`${id}-${one}`} className="font-normal">
                  {SAFETY_LABELS[one]}
                </Label>
              </div>
            ))}
          </RadioGroup>
        </fieldset>
      ) : null}
      {fields.includes("source") ? (
        <div className="flex flex-col gap-1.5">
          <label htmlFor={`${id}-source`} className="font-semibold text-sm">
            Source{" "}
            <span className="font-normal text-muted-foreground">(one per line)</span>
          </label>
          <textarea
            id={`${id}-source`}
            value={draft.source}
            onChange={(event) => onChange({ source: event.target.value })}
            rows={3}
            className="w-full rounded-md border border-control-border bg-card px-2.5 py-2 text-base text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring md:text-xs"
          />
          {sourceNote}
        </div>
      ) : null}
      {fields.includes("listed") ? (
        <div className="flex min-h-10 items-center gap-2 md:min-h-0">
          <Switch
            id={`${id}-listed`}
            checked={draft.listed}
            onCheckedChange={(listed) => onChange({ listed })}
          />
          <Label htmlFor={`${id}-listed`}>Listed</Label>
        </div>
      ) : null}
    </>
  );
}

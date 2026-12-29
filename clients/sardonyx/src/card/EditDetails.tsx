import { ChevronRight } from "lucide-react";
import { useEffect, useId, useRef } from "react";
import type { Draft, EditField } from "@/post/edit";
import { PostFields } from "@/post/PostFields";
import type { KnownTag } from "@/tags/TagField";
import type { CardDraft, TextField } from "./editing";

export const FIELD =
  "h-10 w-full min-w-0 rounded-md border border-control-border bg-card px-2.5 text-base text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring md:h-8 md:text-sm";

const NOTE = "text-muted-foreground text-xs";

const CARD_FIELDS: readonly { name: TextField; label: string; note?: string }[] = [
  { name: "name", label: "Name" },
  {
    name: "nickname",
    label: "Nickname",
    note: "Used for {{char}} in place of the name, by programs that support it.",
  },
  { name: "creator", label: "Creator" },
  { name: "character_version", label: "Character version" },
];

/** The card's details, for who may edit the card, and the post's fields. */
export function EditDetails({
  texts,
  onText,
  nameProblem,
  savedAsV3,
  post,
  onPost,
  fields,
  canCreateTags,
  knownTags,
  originalTags,
  focusTags,
}: {
  /** null: this user may not edit the card */
  texts: CardDraft["texts"] | null;
  onText(name: TextField, value: string): void;
  nameProblem: boolean;
  /** the nickname makes the card a V3 one */
  savedAsV3: boolean;
  post: Draft;
  onPost(part: Partial<Draft>): void;
  fields: readonly EditField[];
  canCreateTags: boolean;
  knownTags?: readonly KnownTag[];
  originalTags: readonly string[];
  focusTags: boolean;
}) {
  const id = useId();
  const postFields = useRef<HTMLElement>(null);
  useEffect(() => {
    if (focusTags) {
      // the tags are the first of the post's fields
      postFields.current
        ?.querySelector<HTMLElement>("input[type=text], textarea")
        ?.focus();
    }
  }, [focusTags]);
  return (
    <div className="grid gap-6 lg:grid-cols-2">
      {texts ? (
        <section aria-label="Card details" className="flex min-w-0 flex-col gap-4">
          {CARD_FIELDS.map(({ name, label, note }) => (
            <div key={name} className="flex flex-col gap-1.5">
              <label htmlFor={`${id}-${name}`} className="font-semibold text-sm">
                {label}
              </label>
              <input
                id={`${id}-${name}`}
                type="text"
                autoComplete="off"
                value={texts[name]}
                onChange={(event) => onText(name, event.target.value)}
                aria-invalid={name === "name" && nameProblem ? true : undefined}
                aria-describedby={note ? `${id}-${name}-note` : undefined}
                className={FIELD}
              />
              {note ? (
                <p id={`${id}-${name}-note`} className={NOTE}>
                  {note}
                </p>
              ) : null}
              {name === "nickname" && savedAsV3 ? (
                <p role="status" className={NOTE}>
                  This card is saved as V3.
                </p>
              ) : null}
            </div>
          ))}
        </section>
      ) : null}
      {fields.length > 0 ? (
        <section
          ref={postFields}
          aria-label="Post details"
          className="flex min-w-0 flex-col gap-4"
        >
          <PostFields
            draft={post}
            onChange={onPost}
            fields={fields}
            canCreateTags={canCreateTags}
            knownTags={knownTags}
            tagsNote={
              <>
                <p className={NOTE}>
                  The card&rsquo;s tags in Lithica. An exported card gets them too.
                </p>
                {originalTags.length > 0 ? (
                  <details className="group text-xs">
                    <summary className="flex min-h-10 cursor-pointer items-center gap-1 text-muted-foreground md:min-h-0">
                      <ChevronRight
                        aria-hidden
                        className="size-3.5 group-open:rotate-90"
                      />
                      Tags in the original file
                    </summary>
                    <p className="wrap-anywhere pt-1">{originalTags.join(", ")}</p>
                  </details>
                ) : null}
              </>
            }
            sourceNote={
              <p className={NOTE}>
                Put the current address first. Older ones can stay below it.
              </p>
            }
          />
        </section>
      ) : null}
    </div>
  );
}

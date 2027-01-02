import { useId } from "react";
import { PostPicker } from "@/search/PostPicker";
import { lorebookSearch } from "./cardBooks";
import { FIELD } from "./EditDetails";
import { entriesText } from "./lorebook";
import { lorebookPosts, useLorebookName } from "./useLinkedBooks";

/** A field that finds lorebooks by words of their name, to link one. */
export function LorebookPicker({
  linked,
  onChoose,
}: {
  /** shown, and not to be chosen again */
  linked: readonly number[];
  onChoose(id: number): void;
}) {
  const id = useId();
  const nameOf = useLorebookName();
  return (
    <div className="flex max-w-xl flex-col gap-1.5">
      <label htmlFor={id} className="font-semibold text-sm">
        Link a lorebook
      </label>
      <PostPicker
        id={id}
        listLabel="Lorebooks"
        placeholder="Words of its name"
        nothingFound="No lorebook found."
        searchFor={lorebookSearch}
        find={lorebookPosts}
        nameOf={nameOf}
        noteOf={(post) =>
          linked.includes(post.id ?? 0)
            ? "Linked"
            : entriesText(post.lorebook?.entryCount ?? 0)
        }
        isOff={(one) => linked.includes(one)}
        onChoose={onChoose}
        inputClassName={FIELD}
      />
    </div>
  );
}

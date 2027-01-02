import { createContext, useContext } from "react";
import type { PicturePicking } from "@/editor/LargeEditor";
import { PicturePicker } from "@/picker/PicturePicker";
import type { Picture } from "@/picker/pictures";
import { pictureText } from "@/text/insertPicture";
import type { Batch } from "@/upload/send";

/** The card whose texts pictures are put into. */
export interface PictureTarget {
  /** its post */
  card: number;
  /** what an uploaded picture gets from the card */
  batch: Pick<Batch, "safety" | "tags">;
  /** a picture was put in: the previews have to know its address */
  onPicture(picture: Picture): void;
}

const PictureTargetContext = createContext<PictureTarget | null>(null);
/** Null where a text can't name pictures of the site: a lorebook's entries. */
export const PictureTargetProvider = PictureTargetContext;
export const usePictureTarget = () => useContext(PictureTargetContext);

/** The dialog that chooses a picture for a text. */
export function InsertPicture({
  target: { card, batch, onPicture },
  onInsert,
  ...picking
}: PicturePicking & { target: PictureTarget }) {
  return (
    <PicturePicker
      card={card}
      batch={batch}
      onInsert={(picture, description) => {
        onPicture(picture);
        onInsert(pictureText(picture.id, description));
      }}
      {...picking}
    />
  );
}

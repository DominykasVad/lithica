import { cardPicture } from "./cardTags";

// 3:4, as pictures are shown in tiles; enough for the largest place it is
// shown at, on a screen of double density
const WIDTH = 240;
const HEIGHT = 320;

/**
 * A small version of a card file's picture, filling 3:4; null where there is
 * none, or none the browser can draw. The large one is let go of at once.
 */
export async function smallPicture(file: Blob): Promise<Blob | null> {
  const picture = await cardPicture(file);
  if (!picture) {
    return null;
  }
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(picture);
  } catch {
    return null;
  }
  try {
    const canvas = document.createElement("canvas");
    canvas.width = WIDTH;
    canvas.height = HEIGHT;
    const context = canvas.getContext("2d");
    if (!context) {
      return null;
    }
    context.imageSmoothingQuality = "high";
    const scale = Math.max(WIDTH / bitmap.width, HEIGHT / bitmap.height);
    const width = bitmap.width * scale;
    const height = bitmap.height * scale;
    context.drawImage(
      bitmap,
      (WIDTH - width) / 2,
      (HEIGHT - height) / 2,
      width,
      height,
    );
    return await new Promise((resolve) => canvas.toBlob(resolve, "image/webp", 0.85));
  } finally {
    bitmap.close();
  }
}

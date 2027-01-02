const RETURN_IMAGE_KEY = "sardonyx.returnImage";

interface ReturnImageNote {
  cardId: number;
  postId: number;
}

// Fallback when sessionStorage is blocked (e.g. strict privacy settings).
let memoryNote: ReturnImageNote | null = null;

/**
 * Record the picture that was open last from a card so returning to the card's
 * Images tab scrolls to that picture and focuses its link.
 */
export function writeReturnImage(cardId: number, postId: number): void {
  if (
    !Number.isSafeInteger(cardId) ||
    cardId <= 0 ||
    !Number.isSafeInteger(postId) ||
    postId <= 0
  ) {
    return;
  }
  const note: ReturnImageNote = { cardId, postId };
  memoryNote = note;
  try {
    sessionStorage.setItem(RETURN_IMAGE_KEY, JSON.stringify(note));
  } catch {
    // storage blocked: fall back to the in-memory note for SPA navigation
  }
}

/**
 * Read the last opened picture for `cardId` without removing it yet.
 */
export function peekReturnImage(cardId: number): number | null {
  try {
    const raw = sessionStorage.getItem(RETURN_IMAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<ReturnImageNote>;
      if (
        parsed.cardId === cardId &&
        typeof parsed.postId === "number" &&
        Number.isSafeInteger(parsed.postId) &&
        parsed.postId > 0
      ) {
        return parsed.postId;
      }
      return null;
    }
  } catch {
    // storage blocked or malformed: fall back to in-memory note
  }
  return memoryNote?.cardId === cardId ? memoryNote.postId : null;
}

/** Remove any pending return-image note (or only the one for `cardId`). */
export function clearReturnImage(cardId?: number): void {
  if (cardId === undefined || memoryNote?.cardId === cardId) {
    memoryNote = null;
  }
  try {
    if (cardId === undefined) {
      sessionStorage.removeItem(RETURN_IMAGE_KEY);
      return;
    }
    const raw = sessionStorage.getItem(RETURN_IMAGE_KEY);
    if (!raw) {
      return;
    }
    const parsed = JSON.parse(raw) as Partial<ReturnImageNote>;
    if (parsed.cardId === cardId) {
      sessionStorage.removeItem(RETURN_IMAGE_KEY);
    }
  } catch {
    // storage blocked
  }
}

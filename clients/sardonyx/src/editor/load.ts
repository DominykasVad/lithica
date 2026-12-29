type Editor = typeof import("./codeMirror");

/** The editor's code: a chunk of its own, asked for when a text is opened large. */
const load = (): Promise<Editor> => import("./codeMirror");

let failed = 0;

/**
 * Safari never asks again for a module that once failed to load, so a further
 * try needs another address. Only the build knows the chunk's name: it is read
 * from the import it wrote above. Not found, the same import is tried again.
 */
function loadAgain(): Promise<Editor> {
  const path = /import\(\s*["'`]([^"'`]+)["'`]/.exec(String(load))?.[1];
  if (!path) {
    return load();
  }
  const address = new URL(path, import.meta.url);
  address.searchParams.set("again", String(failed));
  return import(/* @vite-ignore */ address.href);
}

export async function loadEditor(): Promise<Editor> {
  try {
    return await (failed ? loadAgain() : load());
  } catch (error) {
    failed++;
    throw error;
  }
}

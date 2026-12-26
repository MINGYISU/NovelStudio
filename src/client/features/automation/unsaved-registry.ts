import { useEffect } from 'react';

/**
 * Text held by a component that the server does not have yet, where no saver registry can see it.
 * A write from outside the app is refused while any of it touches what it would change (CLI-07).
 */
const holds = new Map<string, number>();

export const titleHold = (nodeId: string): string => `title:${nodeId}`;
export const synopsisHold = (nodeId: string): string => `synopsis:${nodeId}`;
export const entryHold = (entryId: string): string => `entry:${entryId}`;

/** Returns the function that lets go again; calling it twice does nothing. */
export function holdUnsaved(key: string): () => void {
  holds.set(key, (holds.get(key) ?? 0) + 1);
  let held = true;
  return () => {
    if (!held) return;
    held = false;
    const left = (holds.get(key) ?? 1) - 1;
    if (left > 0) holds.set(key, left);
    else holds.delete(key);
  };
}

export const isHeld = (key: string): boolean => holds.has(key);
export const anyHeld = (): boolean => holds.size > 0;

export function useUnsavedHold(key: string, unsaved: boolean): void {
  useEffect(() => (unsaved ? holdUnsaved(key) : undefined), [key, unsaved]);
}

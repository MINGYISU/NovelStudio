import { indexPagePath, type Collection, type V2Limits } from './cold-backup-v2-paths.ts';
import { utf8Length } from './cold-backup-v2-records.ts';

/** Pretty JSON as stored in `manifest.json`, `book.json`, `section.json`, `map.json` and index pages. */
export function prettyJson(value: unknown): string {
  return JSON.stringify(value, null, 2) + '\n';
}

export interface BuiltIndexPage {
  /** `manuscript/index.json`, `manuscript/index-0002.json`, … */
  path: string;
  text: string;
  bytes: number;
}

/** Room reserved for the `next` object, whose digits are only known once the later pages exist. */
const NEXT_RESERVE = 96;

/**
 * Cuts an index into pages (COLD_BACKUP_FORMAT §9.6): at most `maxIndexEntries` entries each, and
 * every page fits one physical file. A page names the size of the next one, so pages are serialized
 * from the last to the first. An empty collection is one page with no entries.
 */
export function buildIndexPages(
  collection: Collection,
  entries: readonly unknown[],
  limits: V2Limits,
): BuiltIndexPage[] {
  const empty = prettyJson({ page: 9999, entries: [], next: { bytes: 99999999999, parts: 9999 } });
  const budget = limits.maxFileBytes - utf8Length(empty) - NEXT_RESERVE;

  const groups: unknown[][] = [[]];
  let used = 0;
  for (const entry of entries) {
    // Entries sit two levels deep, so every line of the pretty form is indented four spaces.
    const size =
      utf8Length(
        JSON.stringify(entry, null, 2)
          .split('\n')
          .map((line) => `    ${line}`)
          .join('\n'),
      ) + 2;
    if (size > budget) throw new RangeError('An index entry is larger than one index page.');
    const group = groups[groups.length - 1]!;
    if (group.length >= limits.maxIndexEntries || used + size > budget) {
      groups.push([]);
      used = 0;
    }
    groups[groups.length - 1]!.push(entry);
    used += size;
  }

  const pages: BuiltIndexPage[] = new Array(groups.length);
  let next: { bytes: number; parts: number } | null = null;
  for (let i = groups.length - 1; i >= 0; i--) {
    const text = prettyJson({ page: i + 1, entries: groups[i], next });
    const bytes = utf8Length(text);
    if (bytes > limits.maxFileBytes) throw new RangeError('An index page is larger than one file.');
    pages[i] = { path: indexPagePath(collection, i + 1), text, bytes };
    next = { bytes, parts: 1 };
  }
  return pages;
}

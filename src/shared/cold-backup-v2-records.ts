import { partCount } from './cold-backup-v2-paths.ts';

/**
 * JSONL framing of cold backup v2 (COLD_BACKUP_FORMAT §9.4–9.6). Pure: no Node APIs, no I/O.
 *
 * One record is one line of compact JSON ended by `\n`, at most `maxRecordBytes` bytes with the
 * newline. A value that would break that limit is never refused (D5): a long string moves to a side
 * file (`{"$blob": …}`) and a long array continues in following records (`{"$cont": …}`).
 */

export type PathStep = string | number;

export interface BlobRef {
  /** Number of the side file `blobs/<id>.txt`, from 1. */
  id: number;
  /** Size of the string in UTF-8 bytes. */
  bytes: number;
  /** Physical files holding it (more than one only above `maxFileBytes`). */
  parts: number;
}

export const BLOB_KEY = '$blob';
export const CONT_KEY = '$cont';

export class RecordFormatError extends Error {
  override name = 'RecordFormatError';
}

export class RecordTooLargeError extends Error {
  override name = 'RecordTooLargeError';
}

const isPlainObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/**
 * Sets an own property. `out[key] = value` would change the prototype when the key is `__proto__`
 * (a key JSON.parse creates as a normal property), silently dropping it.
 */
function setOwn(out: Record<string, unknown>, key: string, value: unknown): void {
  Object.defineProperty(out, key, { value, enumerable: true, writable: true, configurable: true });
}

const soleKey = (v: unknown): string | null => {
  if (!isPlainObject(v)) return null;
  const keys = Object.keys(v);
  return keys.length === 1 ? keys[0]! : null;
};

/** Length of a string in UTF-8 bytes (a lone surrogate counts as the 3 bytes of U+FFFD). */
export function utf8Length(text: string): number {
  let bytes = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c < 0x80) bytes += 1;
    else if (c < 0x800) bytes += 2;
    else if (c >= 0xd800 && c <= 0xdbff && i + 1 < text.length) {
      const next = text.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        bytes += 4;
        i += 1;
      } else bytes += 3;
    } else bytes += 3;
  }
  return bytes;
}

// ---------------------------------------------------------------------------------------------
// Writing

export interface SplitOptions {
  maxRecordBytes: number;
  maxFileBytes: number;
  /** Stores a long string as the next side file and returns its number (1, 2, 3, …). */
  allocBlob: (text: string) => number;
}

/** Strings longer than this move to a side file when their record does not fit. */
const blobThreshold = (maxRecordBytes: number) => Math.floor(maxRecordBytes / 8);

/**
 * An object whose only key is `$blob` or `$cont` would be read as a marker. App data never has one,
 * but if it did it is wrapped as `{"$blob":{"literal": …}}` so nothing is ever misread or lost.
 */
function escapeMarkers(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(escapeMarkers);
  if (!isPlainObject(value)) return value;
  const key = soleKey(value);
  if (key === BLOB_KEY || key === CONT_KEY) return { [BLOB_KEY]: { literal: value } };
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value)) setOwn(out, k, escapeMarkers(v));
  return out;
}

function blobify(value: unknown, options: SplitOptions): unknown {
  const threshold = blobThreshold(options.maxRecordBytes);
  const walk = (v: unknown): unknown => {
    if (typeof v === 'string') {
      const bytes = utf8Length(v);
      if (bytes <= threshold) return v;
      const ref: BlobRef = {
        id: options.allocBlob(v),
        bytes,
        parts: partCount(bytes, options.maxFileBytes),
      };
      return { [BLOB_KEY]: ref };
    }
    if (Array.isArray(v)) return v.map(walk);
    if (!isPlainObject(v)) return v;
    if (soleKey(v) === BLOB_KEY) return v;
    const out: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(v)) setOwn(out, k, walk(x));
    return out;
  };
  return walk(value);
}

const jsonBytes = (v: unknown): number => utf8Length(JSON.stringify(v));

/** The array with at least two elements that serializes largest, anywhere inside `value`. */
function findLargestArray(value: unknown): PathStep[] | null {
  let best: { path: PathStep[]; size: number } | null = null;
  const visit = (v: unknown, path: PathStep[]) => {
    if (Array.isArray(v)) {
      if (v.length >= 2) {
        const size = jsonBytes(v);
        if (!best || size > best.size) best = { path, size };
      }
      v.forEach((x, i) => visit(x, [...path, i]));
    } else if (isPlainObject(v)) {
      for (const [k, x] of Object.entries(v)) visit(x, [...path, k]);
    }
  };
  visit(value, []);
  return (best as { path: PathStep[] } | null)?.path ?? null;
}

function getAt(value: unknown, path: readonly PathStep[]): unknown {
  let current = value;
  for (const step of path) current = (current as Record<PathStep, unknown>)[step];
  return current;
}

/** A copy of `value` with the node at `path` replaced (only the objects along the path are copied). */
function setAt(value: unknown, path: readonly PathStep[], replacement: unknown): unknown {
  if (path.length === 0) return replacement;
  const [step, ...rest] = path as [PathStep, ...PathStep[]];
  if (Array.isArray(value)) {
    const copy = value.slice();
    copy[step as number] = setAt(value[step as number], rest, replacement);
    return copy;
  }
  const record = value as Record<string, unknown>;
  const copy: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(record)) setOwn(copy, k, v);
  setOwn(copy, step as string, setAt(record[step as string], rest, replacement));
  return copy;
}

/**
 * Turns one logical record into the lines to write (without their newlines). A record that fits is
 * one line. Otherwise strings above `maxRecordBytes / 8` move to side files (through `allocBlob`),
 * and if it still does not fit its largest array is cut: the first part stays in the record and the
 * rest follows in `$cont` records, recursively for an item that is itself too large.
 */
export function splitRecord(record: unknown, options: SplitOptions): string[] {
  const max = options.maxRecordBytes;
  const escaped = escapeMarkers(record);
  const whole = JSON.stringify(escaped);
  if (utf8Length(whole) + 1 <= max) return [whole];

  const lines: string[] = [];
  const fits = (line: string) => utf8Length(line) + 1 <= max;
  const contOf = (path: PathStep[]) => (items: unknown[]) => ({ [CONT_KEY]: { path, items } });

  function appendItems(path: PathStep[], items: unknown[], startIndex: number): void {
    const wrap = contOf(path);
    const overhead = utf8Length(JSON.stringify(wrap([]))) + 1;
    let i = 0;
    let index = startIndex;
    while (i < items.length) {
      let used = 0;
      let n = 0;
      while (i + n < items.length) {
        const add = jsonBytes(items[i + n]) + (n > 0 ? 1 : 0);
        if (overhead + used + add > max) break;
        used += add;
        n += 1;
      }
      if (n > 0) {
        lines.push(JSON.stringify(wrap(items.slice(i, i + n))));
        i += n;
        index += n;
        continue;
      }
      emit(items[i], (v) => wrap([v]), [...path, index]);
      i += 1;
      index += 1;
    }
  }

  function emit(rec: unknown, wrap: (v: unknown) => unknown, absolutePath: PathStep[]): void {
    const line = JSON.stringify(wrap(rec));
    if (fits(line)) {
      lines.push(line);
      return;
    }
    const relative = findLargestArray(rec);
    if (!relative) {
      throw new RecordTooLargeError(
        'A record is larger than the record limit and has no array that can continue in the next record.',
      );
    }
    const array = getAt(rec, relative) as unknown[];
    const emptied = setAt(rec, relative, []);
    const capacity = max - (utf8Length(JSON.stringify(wrap(emptied))) + 1);
    let kept = 0;
    let used = 0;
    if (capacity >= 0) {
      while (kept < array.length) {
        const add = jsonBytes(array[kept]) + (kept > 0 ? 1 : 0);
        if (used + add > capacity) break;
        used += add;
        kept += 1;
      }
    }
    if (capacity >= 0) lines.push(JSON.stringify(wrap(setAt(rec, relative, array.slice(0, kept)))));
    else emit(emptied, wrap, absolutePath);
    appendItems([...absolutePath, ...relative], array.slice(kept), kept);
  }

  emit(blobify(escaped, options), (v) => v, []);
  return lines;
}

// ---------------------------------------------------------------------------------------------
// Reading

const isStep = (v: unknown): v is PathStep =>
  typeof v === 'string' || (typeof v === 'number' && Number.isInteger(v) && v >= 0);

function isBlobRef(v: unknown): v is BlobRef {
  return (
    isPlainObject(v) &&
    Number.isInteger(v['id']) &&
    (v['id'] as number) >= 1 &&
    Number.isInteger(v['bytes']) &&
    (v['bytes'] as number) >= 0 &&
    Number.isInteger(v['parts']) &&
    (v['parts'] as number) >= 1
  );
}

/** Replaces every `$blob` marker in a parsed record by the string it stands for. */
export function resolveMarkers(value: unknown, loadBlob: (ref: BlobRef) => string): unknown {
  if (Array.isArray(value)) return value.map((v) => resolveMarkers(v, loadBlob));
  if (!isPlainObject(value)) return value;
  if (soleKey(value) === BLOB_KEY) {
    const marker = value[BLOB_KEY];
    if (isPlainObject(marker) && Object.keys(marker).length === 1 && 'literal' in marker) {
      return marker['literal'];
    }
    if (!isBlobRef(marker)) throw new RecordFormatError('A side-file reference is malformed.');
    return loadBlob(marker);
  }
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value)) setOwn(out, k, resolveMarkers(v, loadBlob));
  return out;
}

function applyContinuation(base: unknown, cont: unknown): void {
  if (!isPlainObject(cont) || !Array.isArray(cont['path']) || !Array.isArray(cont['items'])) {
    throw new RecordFormatError('A continuation record is malformed.');
  }
  const path = cont['path'] as unknown[];
  if (!path.every(isStep)) throw new RecordFormatError('A continuation path is malformed.');
  let target: unknown = base;
  for (const step of path) {
    const next =
      Array.isArray(target) && typeof step === 'number'
        ? target[step]
        : isPlainObject(target) && typeof step === 'string' && Object.hasOwn(target, step)
          ? target[step]
          : undefined;
    if (next === undefined) throw new RecordFormatError('A continuation path does not exist.');
    target = next;
  }
  if (!Array.isArray(target)) throw new RecordFormatError('A continuation path is not an array.');
  // One at a time: a spread of a few hundred thousand items overflows the call stack.
  for (const item of cont['items'] as unknown[]) target.push(item);
}

/**
 * Assembles logical records from lines, one line at a time (so a caller can feed it from an async
 * stream): parses each line, appends continuation records to the record they follow, and resolves
 * side-file markers once a record is complete. Continuation paths refer to the record as written
 * (markers still in place), so they are applied before resolving. A continuation first in the file
 * is an error.
 */
export class RecordReader {
  private pending: unknown;
  private hasPending = false;

  constructor(private readonly loadBlob: (ref: BlobRef) => string) {}

  /** Feeds one line; returns the record that this line completed, if any (at most one). */
  push(line: string): unknown[] {
    let parsed: unknown;
    try {
      parsed = JSON.parse(line);
    } catch {
      throw new RecordFormatError('A record is not valid JSON.');
    }
    if (soleKey(parsed) === CONT_KEY) {
      if (!this.hasPending) {
        throw new RecordFormatError('A continuation record has nothing to continue.');
      }
      applyContinuation(this.pending, (parsed as Record<string, unknown>)[CONT_KEY]);
      return [];
    }
    const done = this.hasPending ? [resolveMarkers(this.pending, this.loadBlob)] : [];
    this.pending = parsed;
    this.hasPending = true;
    return done;
  }

  /** Call after the last line: returns the record still being assembled, if any. */
  finish(): unknown[] {
    if (!this.hasPending) return [];
    const last = resolveMarkers(this.pending, this.loadBlob);
    this.pending = undefined;
    this.hasPending = false;
    return [last];
  }
}

/** Reads logical records from lines already in memory (see `RecordReader`). */
export function* readRecords(
  lines: Iterable<string>,
  loadBlob: (ref: BlobRef) => string,
): Generator<unknown> {
  const reader = new RecordReader(loadBlob);
  for (const line of lines) yield* reader.push(line);
  yield* reader.finish();
}

/**
 * Cuts a stream of byte chunks into JSONL lines. Chunk boundaries may fall anywhere, even inside a
 * multi-byte character: a line is decoded only once its newline has arrived. A line over
 * `maxRecordBytes`, a blank line, invalid UTF-8 or an unterminated last line is an error.
 */
export class JsonlLineReader {
  private pieces: Uint8Array[] = [];
  private size = 0;
  private readonly decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

  constructor(private readonly maxRecordBytes: number) {}

  push(chunk: Uint8Array): string[] {
    const lines: string[] = [];
    let start = 0;
    for (let i = 0; i < chunk.length; i++) {
      if (chunk[i] !== 0x0a) continue;
      this.add(chunk.subarray(start, i));
      lines.push(this.take());
      start = i + 1;
    }
    this.add(chunk.subarray(start));
    return lines;
  }

  finish(): void {
    if (this.size > 0) throw new RecordFormatError('The last record has no newline.');
  }

  private add(bytes: Uint8Array): void {
    if (bytes.length === 0) return;
    this.size += bytes.length;
    if (this.size + 1 > this.maxRecordBytes) {
      throw new RecordFormatError('A record is larger than the record limit.');
    }
    this.pieces.push(bytes);
  }

  private take(): string {
    if (this.size === 0) throw new RecordFormatError('A blank line is not a record.');
    const joined = new Uint8Array(this.size);
    let offset = 0;
    for (const piece of this.pieces) {
      joined.set(piece, offset);
      offset += piece.length;
    }
    this.pieces = [];
    this.size = 0;
    try {
      return this.decoder.decode(joined);
    } catch {
      throw new RecordFormatError('A record is not valid UTF-8.');
    }
  }
}

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { utf8Length, splitRecord, type SplitOptions } from '../../shared/cold-backup-v2-records.ts';
import {
  blobPath,
  isSplittable,
  physicalPaths,
  type V2Limits,
} from '../../shared/cold-backup-v2-paths.ts';
import type { FileInfo } from '../../shared/schemas/cold-backup-v2.ts';

/** Where an export can be made to fail on purpose (tests only). */
export type ExportStage =
  | 'create-folder'
  | 'write'
  | 'fsync-file'
  | 'close-file'
  | 'rename-part'
  | 'fsync-folders'
  | 'verify'
  | 'publish-rename'
  | 'fsync-parent'
  | 'record-last';

export type FaultHook = (stage: ExportStage, detail: string) => void | Promise<void>;

/** A problem of the export's own making (a bug or a file over a bounded limit), never the user's data size. */
export class ExportInternalError extends Error {
  override name = 'ExportInternalError';
}

/** Chunk size for copying a large file (an image) without holding it in memory. */
export const COPY_CHUNK_BYTES = 1024 * 1024;

export interface BufferStats {
  /** Largest single buffer handed to the file system (tests assert it stays small). */
  largestWrite: number;
  /** Largest buffer read from a source file while copying (an image). */
  largestRead: number;
}

/**
 * Writes the files of one export folder: streams bytes into parts of at most `maxFileBytes`, hashes
 * every physical file as it is written, flushes it, and remembers its hash for `SHA256SUMS`.
 */
export class FolderWriter {
  /** Physical path (relative, `/`) to its size and SHA-256, for every file written so far. */
  readonly files = new Map<string, { sha256: string; bytes: number }>();
  readonly stats: BufferStats = { largestWrite: 0, largestRead: 0 };
  private readonly openWriters = new Set<LogicalWriter>();
  private readonly opened = new Set<string>();
  private readonly dirs = new Set<string>();
  private nextBlob = 1;

  constructor(
    readonly root: string,
    readonly limits: V2Limits,
    private readonly fault: FaultHook = () => {},
  ) {
    this.dirs.add('');
  }

  async trip(stage: ExportStage, detail: string): Promise<void> {
    await this.fault(stage, detail);
  }

  private absolute(relative: string): string {
    return path.join(this.root, ...relative.split('/'));
  }

  private async ensureDir(relative: string): Promise<void> {
    const dir = path.posix.dirname(relative);
    if (dir === '.' || this.dirs.has(dir)) return;
    await fs.promises.mkdir(this.absolute(dir), { recursive: true, mode: 0o700 });
    let current = dir;
    while (current !== '.' && !this.dirs.has(current)) {
      this.dirs.add(current);
      current = path.posix.dirname(current);
    }
  }

  /** A small file that is never split (manifest, `section.json`, an index page…); its size is checked. */
  async writeSmall(logical: string, text: string): Promise<FileInfo> {
    if (isSplittable(logical))
      throw new ExportInternalError(`${logical} must be written as a stream.`);
    const bytes = utf8Length(text);
    if (bytes > this.limits.maxFileBytes) {
      throw new ExportInternalError(`${logical} is ${bytes} bytes, over the file limit.`);
    }
    const writer = await this.open(logical);
    await writer.write(Buffer.from(text, 'utf8'));
    return writer.close();
  }

  /** Opens a logical file for streaming; it becomes parts only if it grows past `maxFileBytes`. */
  async open(logical: string): Promise<LogicalWriter> {
    // Paths are built from distinct ids and numbers, so a repeat is a bug that would overwrite a file.
    if (this.opened.has(logical))
      throw new ExportInternalError(`${logical} would be written twice.`);
    this.opened.add(logical);
    await this.ensureDir(logical);
    const writer = new LogicalWriter(this, logical);
    this.openWriters.add(writer);
    return writer;
  }

  /** Called by a writer once it is closed. */
  release(writer: LogicalWriter): void {
    this.openWriters.delete(writer);
  }

  /** After a failure: close every file still open (errors ignored), so no descriptor leaks. */
  async abort(): Promise<void> {
    for (const writer of [...this.openWriters]) await writer.abort();
    this.openWriters.clear();
  }

  /** Reserves the number of the next side file (the string is written by the caller afterwards). */
  reserveBlob(): number {
    return this.nextBlob++;
  }

  record(physical: string, sha256: string, bytes: number): void {
    this.files.set(physical, { sha256, bytes });
  }

  /** Every directory that was created, deepest first, for flushing before the folder is published. */
  directories(): string[] {
    return [...this.dirs].sort((a, b) => b.length - a.length).map((d) => this.absolute(d));
  }

  absolutePath(relative: string): string {
    return this.absolute(relative);
  }
}

/** One logical file being written: part 1 starts as `name.part-0001` and is renamed if no part 2 follows. */
export class LogicalWriter {
  private part = 0;
  private partBytes = 0;
  private total = 0;
  private hash = crypto.createHash('sha256');
  private readonly whole = crypto.createHash('sha256');
  private wholeHex: string | null = null;
  private handle: fs.promises.FileHandle | null = null;
  private closed = false;
  private readonly partPaths: string[] = [];

  constructor(
    private readonly folder: FolderWriter,
    readonly logical: string,
  ) {}

  get bytes(): number {
    return this.total;
  }

  async write(chunk: Uint8Array): Promise<void> {
    let offset = 0;
    while (offset < chunk.length) {
      if (this.handle === null || this.partBytes === this.folder.limits.maxFileBytes) {
        await this.nextPart();
      }
      const room = this.folder.limits.maxFileBytes - this.partBytes;
      const slice = chunk.subarray(offset, offset + Math.min(room, chunk.length - offset));
      await this.folder.trip('write', this.logical);
      await this.handle!.write(slice);
      this.hash.update(slice);
      this.whole.update(slice);
      this.partBytes += slice.length;
      this.total += slice.length;
      this.folder.stats.largestWrite = Math.max(this.folder.stats.largestWrite, slice.length);
      offset += slice.length;
    }
  }

  private async finishPart(): Promise<void> {
    if (this.handle === null) return;
    const handle = this.handle;
    this.handle = null;
    try {
      await this.folder.trip('fsync-file', this.logical);
      await handle.sync();
      await this.folder.trip('close-file', this.logical);
    } finally {
      await handle.close();
    }
    this.folder.record(this.currentName(), this.hash.digest('hex'), this.partBytes);
    this.hash = crypto.createHash('sha256');
  }

  private currentName(): string {
    return this.partPaths[this.partPaths.length - 1]!;
  }

  private async nextPart(): Promise<void> {
    await this.finishPart();
    this.part += 1;
    this.partBytes = 0;
    const name = physicalPaths(this.logical, Math.max(2, this.part))[this.part - 1]!;
    this.partPaths.push(name);
    await this.folder.trip('write', name);
    this.handle = await fs.promises.open(this.folder.absolutePath(name), 'wx', 0o600);
  }

  /** Flushes and closes; renames `name.part-0001` to `name` when the file never needed a second part. */
  async close(): Promise<FileInfo> {
    if (this.closed) throw new ExportInternalError(`${this.logical} was closed twice.`);
    this.closed = true;
    if (this.part === 0) await this.nextPart(); // an empty file is one empty file
    await this.finishPart();
    if (this.part === 1) {
      const from = this.partPaths[0]!;
      await this.folder.trip('rename-part', this.logical);
      await fs.promises.rename(
        this.folder.absolutePath(from),
        this.folder.absolutePath(this.logical),
      );
      const entry = this.folder.files.get(from)!;
      this.folder.files.delete(from);
      this.folder.record(this.logical, entry.sha256, entry.bytes);
    }
    this.wholeHex = this.whole.digest('hex');
    this.folder.release(this);
    return { bytes: this.total, parts: this.part };
  }

  /** SHA-256 of the whole logical file (all parts joined); available after `close()`. */
  get sha256(): string {
    if (this.wholeHex === null) throw new ExportInternalError(`${this.logical} is not closed yet.`);
    return this.wholeHex;
  }

  /** Closes the open file without finishing it (the folder is about to be removed). */
  async abort(): Promise<void> {
    const handle = this.handle;
    this.handle = null;
    this.closed = true;
    await handle?.close().catch(() => {});
    this.folder.release(this);
  }
}

/** Writes `.jsonl` files: one record per line, with long values moved aside as the format requires. */
export class JsonlWriter {
  private writer: LogicalWriter | null = null;
  private records = 0;

  constructor(
    private readonly folder: FolderWriter,
    private readonly logical: string,
  ) {}

  async append(record: unknown): Promise<void> {
    this.writer ??= await this.folder.open(this.logical);
    const blobs: { id: number; text: string }[] = [];
    const options: SplitOptions = {
      maxRecordBytes: this.folder.limits.maxRecordBytes,
      maxFileBytes: this.folder.limits.maxFileBytes,
      allocBlob: (text) => {
        const id = this.folder.reserveBlob();
        blobs.push({ id, text });
        return id;
      },
    };
    const lines = splitRecord(record, options);
    for (const blob of blobs) {
      const side = await this.folder.open(blobPath(blob.id));
      await side.write(Buffer.from(blob.text, 'utf8'));
      await side.close();
    }
    await this.writer.write(Buffer.from(lines.join('\n') + '\n', 'utf8'));
    this.records += 1;
  }

  get count(): number {
    return this.records;
  }

  /** An empty file is written for a collection that has no records (the manifest always points at it). */
  async close(): Promise<FileInfo> {
    this.writer ??= await this.folder.open(this.logical);
    return this.writer.close();
  }
}

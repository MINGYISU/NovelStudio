import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { z } from 'zod';
import {
  INVENTORY_PATH,
  MANIFEST_PATH,
  parseInventoryLine,
  parsePhysicalPath,
  partCount,
  partSizes,
  physicalPaths,
  blobPath,
  type V2Limits,
} from '../../shared/cold-backup-v2-paths.ts';
import {
  JsonlLineReader,
  RecordFormatError,
  RecordReader,
  type BlobRef,
} from '../../shared/cold-backup-v2-records.ts';
import { dispatchColdBackupVersion } from '../../shared/cold-backup-version.ts';
import {
  manifestSchema,
  type FileInfo,
  type Manifest,
} from '../../shared/schemas/cold-backup-v2.ts';

/**
 * Read access to one v2 backup folder (COLD_BACKUP_FORMAT §9), used by the export read-back, by
 * `verify:cold` and by restore. It never follows a symbolic link, accepts only the paths the format
 * defines, and reads records one line at a time. Every file it describes is remembered, so the
 * caller can finally demand that the folder holds exactly the files the structure implies.
 */

/** `structure`: a problem that can never be overridden. `checksum`: a complete, readable file whose bytes changed. */
export type IssueKind = 'structure' | 'checksum';

export type V2ReadErrorCode = 'UNSUPPORTED_FORMAT_VERSION' | 'BACKUP_CHANGED_WHILE_READING';

export class V2ReadError extends Error {
  override name = 'V2ReadError';
  constructor(
    readonly kind: IssueKind,
    message: string,
    /** Set when the caller must tell this problem apart. */
    readonly code?: V2ReadErrorCode,
  ) {
    super(message);
  }
}

const sha256Hex = (data: Uint8Array): string =>
  crypto.createHash('sha256').update(data).digest('hex');

const structure = (message: string, code?: V2ReadErrorCode) =>
  new V2ReadError('structure', message, code);

/**
 * Opens a file for reading without following a symbolic link in its last component, and refuses
 * anything that is not a regular file once open. The scan already refused links; this closes the gap
 * of a file swapped for a link after the scan.
 */
const NO_FOLLOW = fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0);

async function openRegular(file: string): Promise<fs.promises.FileHandle> {
  let handle: fs.promises.FileHandle;
  try {
    handle = await fs.promises.open(file, NO_FOLLOW);
  } catch (err) {
    if ((err as { code?: string }).code === 'ELOOP') {
      throw structure(`${path.basename(file)} is a symbolic link.`);
    }
    throw err;
  }
  if (!(await handle.stat()).isFile()) {
    await handle.close();
    throw structure(`${path.basename(file)} is not a regular file.`);
  }
  return handle;
}

async function readRegular(file: string): Promise<Buffer> {
  const handle = await openRegular(file);
  try {
    return await handle.readFile();
  } finally {
    await handle.close();
  }
}

function readRegularSync(file: string): Buffer {
  let fd: number;
  try {
    fd = fs.openSync(file, NO_FOLLOW);
  } catch (err) {
    if ((err as { code?: string }).code === 'ELOOP') {
      throw structure(`${path.basename(file)} is a symbolic link.`);
    }
    throw err;
  }
  try {
    if (!fs.fstatSync(fd).isFile())
      throw structure(`${path.basename(file)} is not a regular file.`);
    return fs.readFileSync(fd);
  } finally {
    fs.closeSync(fd);
  }
}

/** Finder adds this file when someone opens the folder; it is never part of a backup and is ignored. */
const IGNORED_NAMES = new Set(['.DS_Store']);

const MANIFEST_MAX_BYTES = 1024 * 1024;
const READ_CHUNK = 1024 * 1024;
const MAX_DEPTH = 4;

interface LogicalEntry {
  whole: number | null;
  /** part number to size */
  parts: Map<number, number>;
}

/**
 * Strict UTF-8: invalid bytes are an error (never silently replaced), and a leading U+FEFF is kept
 * because it is part of the stored text, not a byte-order mark the app wrote.
 */
export function utf8Decoder(): TextDecoder {
  return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
}

export interface ScanResult {
  /** Relative path (`/`) of every regular file in the folder, to its size. */
  files: Map<string, number>;
  /** Symbolic links and other non-regular entries: reading must stop. */
  unsafe: string[];
  /** Regular files whose names the format does not define. */
  unexpected: string[];
}

export async function scanFolder(root: string): Promise<ScanResult> {
  const result: ScanResult = { files: new Map(), unsafe: [], unexpected: [] };
  const walk = async (dir: string, prefix: string, depth: number): Promise<void> => {
    const entries = await fs.promises.readdir(dir, { withFileTypes: true });
    entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    for (const entry of entries) {
      const rel = prefix === '' ? entry.name : `${prefix}/${entry.name}`;
      if (IGNORED_NAMES.has(entry.name) && entry.isFile()) continue;
      if (entry.isSymbolicLink()) {
        result.unsafe.push(`${rel} is a symbolic link.`);
      } else if (entry.isDirectory()) {
        if (depth >= MAX_DEPTH) result.unexpected.push(rel);
        else await walk(path.join(dir, entry.name), rel, depth + 1);
      } else if (entry.isFile()) {
        if (parsePhysicalPath(rel) === null) result.unexpected.push(rel);
        else result.files.set(rel, (await fs.promises.lstat(path.join(dir, entry.name))).size);
      } else {
        result.unsafe.push(`${rel} is not a regular file.`);
      }
    }
  };
  await walk(root, '', 0);
  return result;
}

export class FolderReader {
  /** Physical files the structure has accounted for so far (see `unaccounted`). */
  readonly used = new Set<string>();
  private readonly logicals = new Map<string, LogicalEntry>();

  /** Set by `expectHashes`: what every physical file must hash to while it is read. */
  private expected: ReadonlyMap<string, string> | null = null;

  private constructor(
    readonly root: string,
    readonly manifest: Manifest,
    readonly scan: ScanResult,
    private readonly manifestBytes: Buffer,
  ) {
    for (const [rel, bytes] of scan.files) {
      const parsed = parsePhysicalPath(rel)!;
      const entry = this.logicals.get(parsed.logical) ?? { whole: null, parts: new Map() };
      if (parsed.part === null) entry.whole = bytes;
      else entry.parts.set(parsed.part, bytes);
      this.logicals.set(parsed.logical, entry);
    }
  }

  get limits(): V2Limits {
    return this.manifest.limits;
  }

  /**
   * Opens a folder: refuses a symbolic link or anything that is not a folder, scans it without
   * following links, and reads the manifest (version checks first). Nothing else is read.
   */
  static async open(root: string): Promise<FolderReader> {
    let stat: fs.Stats;
    try {
      stat = await fs.promises.lstat(root);
    } catch {
      throw structure('The folder could not be read.');
    }
    if (stat.isSymbolicLink()) throw structure('The backup folder is a symbolic link.');
    if (!stat.isDirectory()) throw structure('This is not a folder.');

    // Look for the manifest before walking the folder, so a wrong folder is refused at once.
    let manifestStat: fs.Stats;
    try {
      manifestStat = await fs.promises.lstat(path.join(root, MANIFEST_PATH));
    } catch {
      throw structure('manifest.json is missing.');
    }
    if (manifestStat.isSymbolicLink()) throw structure('manifest.json is a symbolic link.');
    if (!manifestStat.isFile()) throw structure('manifest.json is missing.');

    const scan = await scanFolder(root);
    if (scan.unsafe.length > 0) throw structure(scan.unsafe[0]!);

    const manifestSize = scan.files.get(MANIFEST_PATH);
    if (manifestSize === undefined) throw structure('manifest.json is missing.');
    if (manifestSize > MANIFEST_MAX_BYTES) throw structure('manifest.json is too large.');
    let json: unknown;
    let manifestBytes: Buffer;
    try {
      manifestBytes = await readRegular(path.join(root, MANIFEST_PATH));
      json = JSON.parse(utf8Decoder().decode(manifestBytes));
    } catch {
      throw structure('manifest.json is not valid JSON.');
    }
    const dispatch = dispatchColdBackupVersion(json);
    if (!dispatch.ok) {
      throw dispatch.reason === 'unsupported'
        ? structure(
            `manifest.json uses format version ${dispatch.formatVersion}, which this app does not support. Update NovelStudio to restore it.`,
            'UNSUPPORTED_FORMAT_VERSION',
          )
        : structure('manifest.json is not a NovelStudio cold backup manifest.');
    }
    if (dispatch.version !== 2) {
      throw structure('A version 1 backup is a single file, not a folder.');
    }
    const parsed = manifestSchema.safeParse(json);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      throw structure(
        `manifest.json is invalid at ${issue?.path.join('.') ?? '?'}: ${issue?.message ?? ''}`,
      );
    }
    const reader = new FolderReader(root, parsed.data, scan, manifestBytes);
    reader.used.add(MANIFEST_PATH);
    return reader;
  }

  /**
   * From now on, every physical file this reader reads is hashed as it is read and must match
   * `hashes`: the bytes an earlier pass actually hashed (the verifier's hash pass), not what
   * `SHA256SUMS` says. So the bytes that are checked for structure, or restored, are exactly the
   * bytes that were verified. Any difference, or a file that was not there, is a structure problem
   * (`BACKUP_CHANGED_WHILE_READING`) that no override can skip. The manifest is checked now.
   */
  expectHashes(hashes: ReadonlyMap<string, string>): void {
    this.expected = hashes;
    this.checkHash(MANIFEST_PATH, sha256Hex(this.manifestBytes));
  }

  private checkHash(relative: string, hash: string): void {
    if (!this.expected) return;
    if (this.expected.get(relative) === hash) return;
    throw structure(
      `${relative} changed while the backup was being read.`,
      'BACKUP_CHANGED_WHILE_READING',
    );
  }

  /** A small physical file, whole, checked against `expectHashes` when that is set. */
  private readChecked(relative: string): Buffer {
    const data = readRegularSync(this.absolute(relative));
    this.checkHash(relative, sha256Hex(data));
    return data;
  }

  /**
   * The bytes of a logical file, its parts joined. Only for values the app itself holds in memory
   * whole (one image); everything else is streamed.
   */
  readWhole(logical: string, info: FileInfo): Buffer {
    return Buffer.concat(this.describe(logical, info).map((p) => this.readChecked(p)));
  }

  absolute(relative: string): string {
    return path.join(this.root, ...relative.split('/'));
  }

  /**
   * Checks that the physical files of a logical file are exactly what `info` says (one whole file or
   * parts 1…n of the right sizes, never both) and accounts for them. Returns their relative paths.
   */
  describe(logical: string, info: FileInfo): string[] {
    const { maxFileBytes } = this.limits;
    if (info.parts !== partCount(info.bytes, maxFileBytes)) {
      throw structure(`${logical}: ${info.parts} parts do not fit ${info.bytes} bytes.`);
    }
    const entry = this.logicals.get(logical);
    if (!entry) throw structure(`${logical} is missing.`);
    if (info.parts === 1) {
      if (entry.parts.size > 0) throw structure(`${logical} exists both whole and in parts.`);
      if (entry.whole !== info.bytes) {
        throw structure(`${logical} has ${entry.whole ?? 'no'} bytes, expected ${info.bytes}.`);
      }
    } else {
      if (entry.whole !== null) throw structure(`${logical} exists both whole and in parts.`);
      const numbers = [...entry.parts.keys()].sort((a, b) => a - b);
      if (numbers.length !== info.parts || numbers.some((n, i) => n !== i + 1)) {
        throw structure(`${logical}: parts are missing, repeated or out of order.`);
      }
      const sizes = partSizes(info.bytes, maxFileBytes);
      for (const [i, size] of sizes.entries()) {
        if (entry.parts.get(i + 1) !== size) {
          throw structure(`${logical}: part ${i + 1} has the wrong size.`);
        }
      }
    }
    const paths = physicalPaths(logical, info.parts);
    for (const p of paths) this.used.add(p);
    return paths;
  }

  /** The size of a file that is never split (`section.json`, an index page…), taken from the folder. */
  wholeInfo(logical: string): FileInfo {
    const entry = this.logicals.get(logical);
    if (!entry || entry.whole === null) throw structure(`${logical} is missing.`);
    if (entry.whole > this.limits.maxFileBytes)
      throw structure(`${logical} is over the file limit.`);
    return { bytes: entry.whole, parts: 1 };
  }

  /** Reads and validates a small JSON file that is never split. */
  async json<S extends z.ZodType>(
    logical: string,
    schema: S,
    info: FileInfo = this.wholeInfo(logical),
  ): Promise<z.output<S>> {
    this.describe(logical, info);
    const data = await readRegular(this.absolute(logical));
    this.checkHash(logical, sha256Hex(data));
    let text: string;
    try {
      text = utf8Decoder().decode(data);
    } catch {
      throw structure(`${logical} is not valid UTF-8.`);
    }
    let value: unknown;
    try {
      value = JSON.parse(text);
    } catch {
      throw structure(`${logical} is not valid JSON.`);
    }
    const parsed = schema.safeParse(value);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      throw structure(
        `${logical} is invalid at ${issue?.path.join('.') || '?'}: ${issue?.message ?? ''}`,
      );
    }
    return parsed.data;
  }

  /** The chunks of a logical file in part order, each in a fresh buffer. */
  async *chunks(logical: string, info: FileInfo): AsyncGenerator<Buffer> {
    for (const rel of this.describe(logical, info)) {
      const handle = await openRegular(this.absolute(rel));
      const hash = this.expected ? crypto.createHash('sha256') : null;
      try {
        for (;;) {
          const buffer = Buffer.allocUnsafeSlow(READ_CHUNK);
          const { bytesRead } = await handle.read(buffer, 0, READ_CHUNK, null);
          if (bytesRead === 0) break;
          const chunk = buffer.subarray(0, bytesRead);
          hash?.update(chunk);
          yield chunk;
        }
        if (hash) this.checkHash(rel, hash.digest('hex'));
      } finally {
        await handle.close();
      }
    }
  }

  /** Reads a side file (`blobs/NNNNNNNN.txt`): one value, as large as the largest string the app stores. */
  readBlob(ref: BlobRef): string {
    const logical = blobPath(ref.id);
    const paths = this.describe(logical, { bytes: ref.bytes, parts: ref.parts });
    const data = Buffer.concat(paths.map((p) => this.readChecked(p)));
    try {
      return utf8Decoder().decode(data);
    } catch {
      throw structure(`${logical} is not valid UTF-8.`);
    }
  }

  /** The records of a `.jsonl` file, one at a time, with continuations and side files resolved. */
  async *records(logical: string, info: FileInfo): AsyncGenerator<unknown> {
    const lines = new JsonlLineReader(this.limits.maxRecordBytes);
    const reader = new RecordReader((ref) => this.readBlob(ref));
    try {
      for await (const chunk of this.chunks(logical, info)) {
        for (const line of lines.push(chunk)) yield* reader.push(line);
      }
      lines.finish();
      yield* reader.finish();
    } catch (err) {
      if (err instanceof RecordFormatError) throw structure(`${logical}: ${err.message}`);
      throw err;
    }
  }

  /** Validates every record of a `.jsonl` file with `schema` and returns them (use `forEachRecord` for big files). */
  async forEachRecord<S extends z.ZodType>(
    logical: string,
    info: FileInfo,
    schema: S,
    visit: (record: z.output<S>, index: number) => void | Promise<void>,
  ): Promise<number> {
    let index = 0;
    for await (const record of this.records(logical, info)) {
      const parsed = schema.safeParse(record);
      if (!parsed.success) {
        const issue = parsed.error.issues[0];
        throw structure(
          `${logical}: record ${index + 1} is invalid at ${issue?.path.join('.') || '?'}: ${issue?.message ?? ''}`,
        );
      }
      await visit(parsed.data, index);
      index += 1;
    }
    return index;
  }

  /** The text of a logical file, decoded as UTF-8. Only for values the app itself holds in memory. */
  async text(logical: string, info: FileInfo): Promise<string> {
    const decoder = utf8Decoder();
    let out = '';
    try {
      for await (const chunk of this.chunks(logical, info))
        out += decoder.decode(chunk, { stream: true });
      out += decoder.decode();
    } catch (err) {
      if (err instanceof V2ReadError) throw err;
      throw structure(`${logical} is not valid UTF-8.`);
    }
    return out;
  }

  /** Streams a text file to check it is valid UTF-8 (and ends with a newline) without holding it. */
  async checkText(logical: string, info: FileInfo, endsWithNewline: boolean): Promise<void> {
    const decoder = utf8Decoder();
    let last = -1;
    try {
      for await (const chunk of this.chunks(logical, info)) {
        decoder.decode(chunk, { stream: true });
        last = chunk[chunk.length - 1]!;
      }
      decoder.decode();
    } catch (err) {
      if (err instanceof V2ReadError) throw err;
      throw structure(`${logical} is not valid UTF-8.`);
    }
    if (endsWithNewline && last !== 0x0a)
      throw structure(`${logical} does not end with a newline.`);
  }

  /** Files that exist in the folder but that the structure never accounted for. */
  unaccounted(): string[] {
    return [...this.scan.files.keys()].filter((p) => !this.used.has(p)).sort();
  }

  /** Pages of `SHA256SUMS`, parsed: path to hash. Pages are never split and are accounted for here. */
  async readInventory(): Promise<Map<string, string>> {
    const listed = new Map<string, string>();
    for (let page = 1; page <= this.manifest.files.inventoryPages; page++) {
      const logical =
        page === 1 ? INVENTORY_PATH : `${INVENTORY_PATH}-${String(page).padStart(4, '0')}`;
      const info = this.wholeInfo(logical);
      this.describe(logical, info);
      const text = (await readRegular(this.absolute(logical))).toString('utf8');
      const lines = text.split('\n');
      if (lines.pop() !== '') throw structure(`${logical} does not end with a newline.`);
      for (const line of lines) {
        const entry = parseInventoryLine(line);
        if (!entry) throw structure(`${logical} has a line the format does not allow.`);
        if (parsePhysicalPath(entry.path)!.kind === 'inventory') {
          throw structure(`${logical} lists a checksum page.`);
        }
        if (listed.has(entry.path)) throw structure(`${entry.path} is listed twice in ${logical}.`);
        listed.set(entry.path, entry.sha256);
      }
    }
    return listed;
  }

  /**
   * SHA-256 of every physical file except the checksum pages, in path order. Image files also give
   * the hash of the whole logical file (their parts joined), computed in the same pass.
   */
  async hashAll(): Promise<{ files: Map<string, string>; logical: Map<string, string> }> {
    const files = new Map<string, string>();
    const logicalHashes = new Map<string, crypto.Hash>();
    const buffer = Buffer.allocUnsafeSlow(READ_CHUNK);
    const paths = [...this.scan.files.keys()]
      .filter((p) => parsePhysicalPath(p)!.kind !== 'inventory')
      .sort();
    for (const rel of paths) {
      const parsed = parsePhysicalPath(rel)!;
      const hash = crypto.createHash('sha256');
      let whole: crypto.Hash | undefined;
      if (parsed.kind === 'image') {
        whole = logicalHashes.get(parsed.logical) ?? crypto.createHash('sha256');
        logicalHashes.set(parsed.logical, whole);
      }
      const handle = await openRegular(this.absolute(rel));
      try {
        for (;;) {
          const { bytesRead } = await handle.read(buffer, 0, READ_CHUNK, null);
          if (bytesRead === 0) break;
          const view = buffer.subarray(0, bytesRead);
          hash.update(view);
          whole?.update(view);
        }
      } finally {
        await handle.close();
      }
      files.set(rel, hash.digest('hex'));
    }
    const logical = new Map<string, string>();
    for (const [name, hash] of logicalHashes) logical.set(name, hash.digest('hex'));
    return { files, logical };
  }
}

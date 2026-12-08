import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { entryDirName, inventoryLine } from '../shared/cold-backup-v2-paths.ts';
import { imageIndexPageSchema, sectionIndexPageSchema } from '../shared/schemas/cold-backup-v2.ts';
import { verifyColdBackupV2, type VerifyV2Result } from './services/cold-backup-v2-verify.ts';

const GOLDEN = path.resolve(import.meta.dirname, '../../tests/fixtures/cold-backup-v2');
const FOLDER = '2026-10-20_184909Z__The-Lantern-Road.novelstudio';
const IMAGE = 'images/e45b839a-e1df-4f95-ae6d-2e55d4115e73.png';
const SECTION = 'manuscript/0003__26363a5c';

let tmp: string;
beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'novelstudio-verify-'));
});
afterEach(() => {
  fs.rmSync(tmp, { recursive: true, force: true });
});

/** A copy of a golden folder that a test may damage. */
function copyOf(kind: 'ordinary' | 'split'): string {
  const target = path.join(tmp, kind);
  fs.cpSync(path.join(GOLDEN, kind, FOLDER), target, { recursive: true });
  return target;
}

const read = (root: string, rel: string) => fs.readFileSync(path.join(root, rel));
const write = (root: string, rel: string, data: string | Buffer) =>
  fs.writeFileSync(path.join(root, rel), data);
const remove = (root: string, rel: string) => fs.rmSync(path.join(root, rel));
type Step = string | number;
/** Parsed JSON that a test damages on purpose; the verifier is what checks it. */
const json = (root: string, rel: string): unknown => JSON.parse(read(root, rel).toString('utf8'));
const get = (doc: unknown, steps: Step[]): unknown =>
  steps.reduce<unknown>((cur, step) => (cur as Record<Step, unknown>)[step], doc);
const set = (doc: unknown, steps: Step[], value: unknown): void => {
  (get(doc, steps.slice(0, -1)) as Record<Step, unknown>)[steps[steps.length - 1]!] = value;
};
const unset = (doc: unknown, steps: Step[]): void => {
  delete (get(doc, steps.slice(0, -1)) as Record<Step, unknown>)[steps[steps.length - 1]!];
};
const writeJson = (root: string, rel: string, value: unknown) =>
  write(root, rel, JSON.stringify(value, null, 2) + '\n');

function flipByte(root: string, rel: string, at = 10) {
  const data = Buffer.from(read(root, rel));
  data[at] = data[at]! ^ 0x01;
  write(root, rel, data);
}

/** Recomputes the checksum list (one page) so only the structure change under test is seen. */
function resign(root: string) {
  const files: string[] = [];
  const walk = (dir: string, prefix: string) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const rel = prefix ? `${prefix}/${e.name}` : e.name;
      if (e.isDirectory()) walk(path.join(dir, e.name), rel);
      else if (!/^SHA256SUMS/.test(e.name)) files.push(rel);
    }
  };
  walk(root, '');
  files.sort();
  const lines = files.map((f) =>
    inventoryLine(crypto.createHash('sha256').update(read(root, f)).digest('hex'), f),
  );
  write(root, 'SHA256SUMS', lines.join('\n') + '\n');
}

const kinds = (r: VerifyV2Result) => [...new Set(r.issues.map((i) => i.kind))].sort();
const messages = (r: VerifyV2Result) => r.problems.join(' | ');

describe('verifyColdBackupV2: the golden folders', () => {
  for (const kind of ['ordinary', 'split'] as const) {
    it(`${kind} verifies and reports what it counted`, async () => {
      const root = copyOf(kind);
      const manifest = json(root, 'manifest.json');
      const result = await verifyColdBackupV2(root);
      expect(result).toMatchObject({ ok: true, checksum: 'ok', problems: [], issues: [] });
      expect(result.stats).toEqual(get(manifest, ['stats']));
    });
  }

  it('ignores the .DS_Store file Finder adds, anywhere in the folder', async () => {
    const root = copyOf('split');
    write(root, '.DS_Store', 'noise');
    write(root, 'manuscript/.DS_Store', 'noise');
    expect(await verifyColdBackupV2(root)).toMatchObject({ ok: true });
  });
});

describe('verifyColdBackupV2: missing, repeated and out-of-order parts', () => {
  it('a missing last part', async () => {
    const root = copyOf('split');
    remove(root, `${IMAGE}.part-0004`);
    const result = await verifyColdBackupV2(root);
    expect(result.ok).toBe(false);
    expect(kinds(result)).toContain('structure');
    expect(messages(result)).toMatch(/missing/);
    expect(result.stats).toBeNull();
  });

  it('a missing middle part', async () => {
    const root = copyOf('split');
    remove(root, `${IMAGE}.part-0002`);
    const result = await verifyColdBackupV2(root);
    expect(kinds(result)).toContain('structure');
    expect(messages(result)).toMatch(/parts are missing, repeated or out of order/);
  });

  it('a part renumbered so the sequence has a gap', async () => {
    const root = copyOf('split');
    fs.renameSync(path.join(root, `${IMAGE}.part-0004`), path.join(root, `${IMAGE}.part-0005`));
    const result = await verifyColdBackupV2(root);
    expect(result.ok).toBe(false);
    expect(messages(result)).toMatch(/out of order|missing/);
  });

  it('two parts swapped (same names, sizes differ at the end)', async () => {
    const root = copyOf('split');
    const a = read(root, `${IMAGE}.part-0001`);
    const b = read(root, `${IMAGE}.part-0004`);
    write(root, `${IMAGE}.part-0001`, b);
    write(root, `${IMAGE}.part-0004`, a);
    const result = await verifyColdBackupV2(root);
    expect(result.ok).toBe(false);
    expect(messages(result)).toMatch(/wrong size/);
  });

  it('a part with the right name but a different size', async () => {
    const root = copyOf('split');
    fs.truncateSync(path.join(root, `${IMAGE}.part-0001`), 100);
    expect(messages(await verifyColdBackupV2(root))).toMatch(/wrong size/);
  });

  it('a part number 0000', async () => {
    const root = copyOf('split');
    fs.copyFileSync(path.join(root, `${IMAGE}.part-0001`), path.join(root, `${IMAGE}.part-0000`));
    expect(messages(await verifyColdBackupV2(root))).toMatch(/not a file the format defines/);
  });

  it('a file that exists both whole and in parts', async () => {
    const root = copyOf('split');
    write(root, IMAGE, 'whole');
    expect(messages(await verifyColdBackupV2(root))).toMatch(/both whole and in parts/);
  });

  it('a part number on a file that is never split', async () => {
    const root = copyOf('split');
    write(root, 'book.json.part-0001', '{}');
    expect(messages(await verifyColdBackupV2(root))).toMatch(/not a file the format defines/);
  });

  it('a part count that does not fit the size the structure declares', async () => {
    const root = copyOf('split');
    const page = imageIndexPageSchema.parse(json(root, 'images/index.json'));
    const next = imageIndexPageSchema.parse(json(root, 'images/index-0002.json'));
    const split = [...page.entries, ...next.entries].find((e) => e.file.parts === 4)!;
    const where = page.entries.includes(split) ? page : next;
    split.file.parts = 3;
    writeJson(root, where === page ? 'images/index.json' : 'images/index-0002.json', where);
    expect((await verifyColdBackupV2(root)).ok).toBe(false);
  });
});

describe('verifyColdBackupV2: changed bytes in an otherwise complete backup', () => {
  it('a changed image byte is a checksum problem, not a structural one', async () => {
    const root = copyOf('split');
    flipByte(root, `${IMAGE}.part-0002`);
    const result = await verifyColdBackupV2(root);
    expect(result).toMatchObject({ ok: false, checksum: 'mismatch' });
    expect(kinds(result)).toEqual(['checksum']);
    expect(result.problems.length).toBeGreaterThanOrEqual(2); // the part and the image's own checksum
  });

  it('a changed README or text byte is a checksum problem', async () => {
    const root = copyOf('ordinary');
    flipByte(root, 'README.txt', 3);
    const result = await verifyColdBackupV2(root);
    expect(kinds(result)).toEqual(['checksum']);
    expect(messages(result)).toMatch(/README\.txt does not match/);
  });

  it('a change that also breaks the structure (invalid JSON) can never be overridden', async () => {
    const root = copyOf('ordinary');
    const rel = `${SECTION}/section.json`;
    write(root, rel, '{ broken '.padEnd(read(root, rel).length, ' '));
    const result = await verifyColdBackupV2(root);
    expect(kinds(result)).toEqual(['checksum', 'structure']);
  });
});

describe('verifyColdBackupV2: the checksum list must cover exactly the folder', () => {
  it('a file in the folder that the list does not name', async () => {
    const root = copyOf('ordinary');
    write(root, 'codex/entries.jsonl.part-0001', '');
    // an unlisted file with a valid name is not part of the structure either
    const result = await verifyColdBackupV2(root);
    expect(kinds(result)).toContain('structure');
    expect(messages(result)).toMatch(/not listed/);
  });

  it('a name the format does not define', async () => {
    const root = copyOf('ordinary');
    write(root, 'notes.txt', 'mine');
    expect(messages(await verifyColdBackupV2(root))).toMatch(
      /notes\.txt is not a file the format defines/,
    );
  });

  it('a listed file that is missing', async () => {
    const root = copyOf('ordinary');
    remove(root, 'codex/categories.jsonl');
    const result = await verifyColdBackupV2(root);
    expect(result.ok).toBe(false);
    expect(messages(result)).toMatch(/categories\.jsonl/);
  });

  it('a deleted checksum page', async () => {
    const root = copyOf('split');
    remove(root, 'SHA256SUMS-0002');
    const result = await verifyColdBackupV2(root);
    expect(result).toMatchObject({ ok: false, checksum: 'mismatch' });
    expect(messages(result)).toMatch(/SHA256SUMS-0002 is missing/);
  });

  it('an extra checksum page the manifest does not count', async () => {
    const root = copyOf('ordinary');
    fs.copyFileSync(path.join(root, 'SHA256SUMS'), path.join(root, 'SHA256SUMS-0002'));
    expect(messages(await verifyColdBackupV2(root))).toMatch(
      /SHA256SUMS-0002 is not part of this backup/,
    );
  });

  it('no checksum list at all', async () => {
    const root = copyOf('ordinary');
    remove(root, 'SHA256SUMS');
    expect(await verifyColdBackupV2(root)).toMatchObject({ ok: false, checksum: 'missing' });
  });

  it('a listed path that escapes the folder or is not a path the format defines', async () => {
    const root = copyOf('ordinary');
    const lines = read(root, 'SHA256SUMS').toString('utf8');
    write(root, 'SHA256SUMS', lines + `${'0'.repeat(64)}  ../outside.txt\n`);
    expect(messages(await verifyColdBackupV2(root))).toMatch(/line the format does not allow/);
  });

  it('a file listed twice', async () => {
    const root = copyOf('ordinary');
    const first = read(root, 'SHA256SUMS').toString('utf8').split('\n')[0]!;
    write(root, 'SHA256SUMS', read(root, 'SHA256SUMS').toString('utf8') + first + '\n');
    expect(messages(await verifyColdBackupV2(root))).toMatch(/listed twice/);
  });

  it('a checksum page that lists a checksum page', async () => {
    const root = copyOf('ordinary');
    write(
      root,
      'SHA256SUMS',
      read(root, 'SHA256SUMS').toString('utf8') + `${'0'.repeat(64)}  SHA256SUMS-0002\n`,
    );
    expect(messages(await verifyColdBackupV2(root))).toMatch(/lists a checksum page/);
  });
});

describe('verifyColdBackupV2: never follows a link', () => {
  it('a symbolic link inside the folder stops everything before any file is read', async () => {
    const root = copyOf('ordinary');
    const outside = path.join(tmp, 'secret.txt');
    write(tmp, 'secret.txt', 'outside');
    remove(root, 'README.txt');
    fs.symlinkSync(outside, path.join(root, 'README.txt'));
    const result = await verifyColdBackupV2(root);
    expect(result.ok).toBe(false);
    expect(messages(result)).toMatch(/README\.txt is a symbolic link/);
    expect(result.stats).toBeNull();
  });

  it('a symbolic link to a folder inside the folder', async () => {
    const root = copyOf('ordinary');
    fs.symlinkSync(path.join(root, 'codex'), path.join(root, 'blobs'));
    expect(messages(await verifyColdBackupV2(root))).toMatch(/blobs is a symbolic link/);
  });

  it('a backup folder that is itself a symbolic link', async () => {
    const root = copyOf('ordinary');
    const link = path.join(tmp, 'link');
    fs.symlinkSync(root, link);
    expect(messages(await verifyColdBackupV2(link))).toMatch(/symbolic link/);
  });

  it('something that is not a folder, or does not exist', async () => {
    write(tmp, 'file.txt', 'x');
    expect(messages(await verifyColdBackupV2(path.join(tmp, 'file.txt')))).toMatch(/not a folder/);
    expect(messages(await verifyColdBackupV2(path.join(tmp, 'nothing')))).toMatch(
      /could not be read/,
    );
  });
});

describe('verifyColdBackupV2: the manifest', () => {
  const resigned = async (edit: (m: unknown) => void) => {
    const root = copyOf('ordinary');
    const manifest = json(root, 'manifest.json');
    edit(manifest);
    writeJson(root, 'manifest.json', manifest);
    resign(root);
    return { root, result: await verifyColdBackupV2(root) };
  };

  it('a newer format version is refused before anything else is read', async () => {
    const { result } = await resigned((m) => set(m, ['formatVersion'], 3));
    expect(messages(result)).toMatch(/format version 3/);
    expect(result.issues).toHaveLength(1);
  });

  it('another format is not a cold backup', async () => {
    const { result } = await resigned((m) => set(m, ['format'], 'something.else'));
    expect(messages(result)).toMatch(/not a NovelStudio cold backup manifest/);
  });

  it('a version 1 number is not read as a folder', async () => {
    const { result } = await resigned((m) => set(m, ['formatVersion'], 1));
    expect(messages(result)).toMatch(/version 1 backup is a single file/);
  });

  it('a manifest that is not JSON, or that is missing', async () => {
    const root = copyOf('ordinary');
    write(root, 'manifest.json', 'nope');
    expect(messages(await verifyColdBackupV2(root))).toMatch(/not valid JSON/);
    remove(root, 'manifest.json');
    expect(messages(await verifyColdBackupV2(root))).toMatch(/manifest\.json is missing/);
  });

  it('limits outside the format bounds', async () => {
    const { result } = await resigned((m) => set(m, ['limits', 'maxFileBytes'], 100));
    expect(result.ok).toBe(false);
    expect(messages(result)).toMatch(/manifest\.json is invalid/);
  });

  it('counts that do not equal what is in the folder', async () => {
    const { result } = await resigned((m) =>
      set(m, ['stats', 'words'], (get(m, ['stats', 'words']) as number) + 1),
    );
    expect(kinds(result)).toEqual(['structure']);
    expect(messages(result)).toMatch(/stats\.words says 16 but the folder contains 15/);
  });

  it('snapshotsIncluded that disagrees with the files', async () => {
    const { result } = await resigned((m) => set(m, ['snapshotsIncluded'], false));
    expect(messages(result)).toMatch(/snapshotsIncluded does not match/);
  });

  it('a checksum page count that is too high', async () => {
    const { result } = await resigned((m) => set(m, ['files', 'inventoryPages'], 2));
    expect(messages(result)).toMatch(/SHA256SUMS-0002 is missing/);
  });

  it('a README that is missing', async () => {
    const root = copyOf('ordinary');
    remove(root, 'README.txt');
    resign(root);
    expect(messages(await verifyColdBackupV2(root))).toMatch(/README\.txt is missing/);
  });
});

describe('verifyColdBackupV2: rules that span several files', () => {
  const edited = async (
    rel: string,
    edit: (doc: unknown) => void,
    kind: 'ordinary' | 'split' = 'ordinary',
  ) => {
    const root = copyOf(kind);
    const doc = json(root, rel);
    edit(doc);
    writeJson(root, rel, doc);
    if (kind === 'ordinary') resign(root);
    return verifyColdBackupV2(root);
  };

  it('a deletion stamp on a section that is not the top of a trashed subtree', async () => {
    const root = copyOf('ordinary');
    const index = sectionIndexPageSchema.parse(json(root, 'trash/index.json'));
    const child = index.entries.find((e) => e.depth > 0)!;
    const rel = `trash/${child.dir}/section.json`;
    const section = json(root, rel);
    set(section, ['deletedAt'], '2026-01-01T00:00:00.000Z');
    set(section, ['originalParentId'], null);
    writeJson(root, rel, section);
    resign(root);
    expect(messages(await verifyColdBackupV2(root))).toMatch(
      /deletion details are on the wrong section/,
    );
  });

  it('a trashed subtree top without its stamp', async () => {
    const root = copyOf('ordinary');
    const index = sectionIndexPageSchema.parse(json(root, 'trash/index.json'));
    const top = index.entries.find((e) => e.depth === 0)!;
    const rel = `trash/${top.dir}/section.json`;
    const section = json(root, rel);
    unset(section, ['deletedAt']);
    writeJson(root, rel, section);
    resign(root);
    expect(messages(await verifyColdBackupV2(root))).toMatch(
      /deletion details are on the wrong section/,
    );
  });

  it('a stamp on a manuscript section', async () => {
    const result = await edited(`${SECTION}/section.json`, (s) =>
      set(s, ['deletedAt'], '2026-01-01T00:00:00.000Z'),
    );
    expect(messages(result)).toMatch(/deletion details/);
  });

  it('a section file that disagrees with the index', async () => {
    const result = await edited(`${SECTION}/section.json`, (s) =>
      set(s, ['displayTitle'], 'Someone else'),
    );
    expect(messages(result)).toMatch(/does not match the index/);
  });

  it('a folder name that is not the one the format derives', async () => {
    const result = await edited('manuscript/index.json', (p) =>
      set(p, ['entries', 1, 'dir'], '0007__86da67b3'),
    );
    expect(messages(result)).toMatch(/unexpected folder name/);
  });

  it('a section nested too deep', async () => {
    const result = await edited('manuscript/index.json', (p) => set(p, ['entries', 1, 'depth'], 3));
    expect(messages(result)).toMatch(/nested too deep/);
  });

  it('an index page that says it is another page', async () => {
    const result = await edited('manuscript/index.json', (p) => set(p, ['page'], 2));
    expect(messages(result)).toMatch(/says it is page 2/);
  });

  it('an index page that lists more entries than the manifest allows', async () => {
    const root = copyOf('split');
    const m = json(root, 'manifest.json');
    set(m, ['limits', 'maxIndexEntries'], 1);
    writeJson(root, 'manifest.json', m);
    expect(messages(await verifyColdBackupV2(root))).toMatch(/lists too many entries|invalid/);
  });

  it('an image whose two sizes disagree', async () => {
    const result = await edited('images/index.json', (p) =>
      set(p, ['entries', 0, 'bytes'], (get(p, ['entries', 0, 'bytes']) as number) + 1),
    );
    expect(messages(result)).toMatch(/two different sizes/);
  });

  it('an image whose index checksum is not its bytes is a checksum problem', async () => {
    const result = await edited('images/index.json', (p) =>
      set(p, ['entries', 0, 'sha256'], 'f'.repeat(64)),
    );
    expect(kinds(result)).toEqual(['checksum']);
    expect(messages(result)).toMatch(/does not match the checksum in the image index/);
  });

  it('a whole-document section that holds more than one record', async () => {
    const root = copyOf('ordinary');
    const rel = `${SECTION}/section.json`;
    const section = json(root, rel);
    expect(get(section, ['contentForm'])).toBe('blocks');
    set(section, ['contentForm'], 'whole');
    writeJson(root, rel, section);
    resign(root);
    expect(messages(await verifyColdBackupV2(root))).toMatch(/exactly one record/);
  });

  it('a section file whose content flags disagree', async () => {
    const result = await edited(`${SECTION}/section.json`, (s) => set(s, ['contentForm'], null));
    expect(messages(result)).toMatch(/contentForm must be null exactly when content is null/);
  });

  it('a text file without its closing newline', async () => {
    const root = copyOf('ordinary');
    const rel = `${SECTION}/text.txt`;
    const text = read(root, rel);
    write(root, rel, text.subarray(0, text.length - 1));
    const section = json(root, `${SECTION}/section.json`);
    set(section, ['text', 'bytes'], (get(section, ['text', 'bytes']) as number) - 1);
    writeJson(root, `${SECTION}/section.json`, section);
    resign(root);
    expect(messages(await verifyColdBackupV2(root))).toMatch(/does not end with a newline/);
  });

  it('a text file that is not UTF-8', async () => {
    const root = copyOf('ordinary');
    const rel = `${SECTION}/text.txt`;
    const text = Buffer.from(read(root, rel));
    text[0] = 0xff;
    write(root, rel, text);
    resign(root);
    expect(messages(await verifyColdBackupV2(root))).toMatch(/not valid UTF-8/);
  });

  it('a record that is not valid JSON, or is not an object', async () => {
    const root = copyOf('ordinary');
    const rel = `${SECTION}/content.jsonl`;
    const text = read(root, rel).toString('utf8');
    const section = json(root, `${SECTION}/section.json`);
    const broken =
      '{"type":"paragraph"' + ' '.repeat(5) + '\n' + text.split('\n').slice(1).join('\n');
    write(root, rel, broken);
    set(section, ['content', 'bytes'], Buffer.byteLength(broken));
    writeJson(root, `${SECTION}/section.json`, section);
    resign(root);
    expect(messages(await verifyColdBackupV2(root))).toMatch(/not valid JSON/);
  });

  it('a record line without its newline', async () => {
    const root = copyOf('ordinary');
    const rel = `${SECTION}/content.jsonl`;
    const text = read(root, rel);
    write(root, rel, text.subarray(0, text.length - 1));
    const section = json(root, `${SECTION}/section.json`);
    set(section, ['content', 'bytes'], (get(section, ['content', 'bytes']) as number) - 1);
    writeJson(root, `${SECTION}/section.json`, section);
    resign(root);
    expect(messages(await verifyColdBackupV2(root))).toMatch(/no newline/);
  });

  it('a side file that is missing', async () => {
    const root = copyOf('split');
    remove(root, 'blobs/00000001.txt');
    const result = await verifyColdBackupV2(root);
    expect(result.ok).toBe(false);
    expect(messages(result)).toMatch(/blobs\/00000001\.txt/);
  });

  it('a damaged side file of the right size is a checksum problem only', async () => {
    const root = copyOf('split');
    flipByte(root, 'blobs/00000001.txt', 3);
    const result = await verifyColdBackupV2(root);
    expect(result.checksum).toBe('mismatch');
    expect(kinds(result)).toEqual(['checksum']);
  });

  it('a map folder that is not the one the format derives', async () => {
    const result = await edited(
      'maps/index.json',
      (p) => set(p, ['entries', 0, 'dir'], '0009__834d26e9'),
      'ordinary',
    );
    expect(messages(result)).toMatch(/unexpected folder name/);
  });
});

describe('verifyColdBackupV2: review follow-up (Opus 5.5)', () => {
  it('a section id in both the manuscript and the trash', async () => {
    const root = copyOf('ordinary');
    const manuscript = sectionIndexPageSchema.parse(json(root, 'manuscript/index.json'));
    const trash = sectionIndexPageSchema.parse(json(root, 'trash/index.json'));
    const taken = manuscript.entries[0]!.id;
    const entry = trash.entries[0]!;
    const newDir = entryDirName(1, trash.entries.length, taken);
    fs.renameSync(path.join(root, 'trash', entry.dir), path.join(root, 'trash', newDir));
    const sectionRel = `trash/${newDir}/section.json`;
    const section = json(root, sectionRel);
    set(section, ['id'], taken);
    writeJson(root, sectionRel, section);
    entry.id = taken;
    entry.dir = newDir;
    writeJson(root, 'trash/index.json', trash);
    const manifest = json(root, 'manifest.json');
    set(manifest, ['files', 'trash', 'bytes'], read(root, 'trash/index.json').length);
    writeJson(root, 'manifest.json', manifest);
    resign(root);
    expect(messages(await verifyColdBackupV2(root))).toMatch(/trash: an id appears twice/);
  });

  it('two image ids that differ only in case (one file for both)', async () => {
    const root = copyOf('ordinary');
    const page = imageIndexPageSchema.parse(json(root, 'images/index.json'));
    const [first, second] = page.entries;
    second!.id = first!.id.toUpperCase();
    second!.mime = first!.mime;
    second!.bytes = first!.bytes;
    second!.sha256 = first!.sha256;
    second!.file = first!.file;
    writeJson(root, 'images/index.json', page);
    const manifest = json(root, 'manifest.json');
    set(manifest, ['files', 'images', 'bytes'], read(root, 'images/index.json').length);
    writeJson(root, 'manifest.json', manifest);
    resign(root);
    expect(messages(await verifyColdBackupV2(root))).toMatch(/images: an id appears twice/);
  });

  it('looks for the manifest before walking the folder', async () => {
    const root = path.join(tmp, 'not-a-backup');
    fs.mkdirSync(path.join(root, 'locked'), { recursive: true });
    fs.chmodSync(path.join(root, 'locked'), 0o000);
    try {
      const result = await verifyColdBackupV2(root);
      expect(result.problems).toEqual(['manifest.json is missing.']);
    } finally {
      fs.chmodSync(path.join(root, 'locked'), 0o700);
    }
  });

  it('a manifest that is a symbolic link', async () => {
    const root = copyOf('ordinary');
    fs.renameSync(path.join(root, 'manifest.json'), path.join(tmp, 'manifest.json'));
    fs.symlinkSync(path.join(tmp, 'manifest.json'), path.join(root, 'manifest.json'));
    expect(messages(await verifyColdBackupV2(root))).toMatch(/manifest\.json is a symbolic link/);
  });
});

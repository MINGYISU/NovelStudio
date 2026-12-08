import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { FolderWriter, ExportInternalError, JsonlWriter } from './services/cold-backup-v2-files.ts';

const LIMITS = { maxFileBytes: 4096, maxRecordBytes: 1024, maxIndexEntries: 10 };
const sha = (b: Uint8Array) => crypto.createHash('sha256').update(b).digest('hex');

let root: string;
let writer: FolderWriter;
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'novelstudio-files-'));
  writer = new FolderWriter(root, LIMITS);
});
afterEach(async () => {
  await writer.abort();
  fs.rmSync(root, { recursive: true, force: true });
});

const names = () => fs.readdirSync(root, { recursive: true }).map(String).sort();

async function writeLogical(logical: string, data: Buffer, pieces = 1) {
  const file = await writer.open(logical);
  const size = Math.ceil(data.length / pieces);
  for (let at = 0; at < data.length; at += size) await file.write(data.subarray(at, at + size));
  return { file, info: await file.close() };
}

describe('FolderWriter parts', () => {
  it('a file of exactly maxFileBytes stays one whole file', async () => {
    const data = Buffer.alloc(4096, 1);
    const { info } = await writeLogical('text.txt', data);
    expect(info).toEqual({ bytes: 4096, parts: 1 });
    expect(names()).toEqual(['text.txt']);
  });

  it('one byte more makes two parts, the first exactly maxFileBytes', async () => {
    const data = Buffer.alloc(4097, 2);
    const { info } = await writeLogical('text.txt', data);
    expect(info).toEqual({ bytes: 4097, parts: 2 });
    expect(names()).toEqual(['text.txt.part-0001', 'text.txt.part-0002']);
    expect(fs.statSync(path.join(root, 'text.txt.part-0001')).size).toBe(4096);
    expect(fs.statSync(path.join(root, 'text.txt.part-0002')).size).toBe(1);
  });

  it('cuts at the same places however the bytes arrive, and joins back to the original', async () => {
    const data = crypto.randomBytes(3 * 4096 + 17);
    for (const pieces of [1, 3, 7, 4096, 1000]) {
      const dir = path.join(root, `p${pieces}`);
      fs.mkdirSync(dir);
      const w = new FolderWriter(dir, LIMITS);
      const file = await w.open('images/a.png');
      const step = Math.ceil(data.length / pieces);
      for (let at = 0; at < data.length; at += step) await file.write(data.subarray(at, at + step));
      const info = await file.close();
      expect(info).toEqual({ bytes: data.length, parts: 4 });
      const parts = [1, 2, 3, 4].map((n) =>
        fs.readFileSync(path.join(dir, `images/a.png.part-000${n}`)),
      );
      expect(parts.map((p) => p.length)).toEqual([4096, 4096, 4096, 17]);
      expect(Buffer.concat(parts).equals(data)).toBe(true);
      expect(file.sha256).toBe(sha(data));
      for (const [i, p] of parts.entries()) {
        expect(w.files.get(`images/a.png.part-000${i + 1}`)).toEqual({
          sha256: sha(p),
          bytes: p.length,
        });
      }
    }
  });

  it('an empty file is one empty file', async () => {
    const file = await writer.open('codex/entries.jsonl');
    expect(await file.close()).toEqual({ bytes: 0, parts: 1 });
    expect(names()).toEqual(['codex', 'codex/entries.jsonl']);
    expect(writer.files.get('codex/entries.jsonl')).toEqual({
      sha256: sha(Buffer.alloc(0)),
      bytes: 0,
    });
  });

  it('records the hash and size of the final name after the rename of a single part', async () => {
    const data = Buffer.from('hello');
    await writeLogical('blobs/00000001.txt', data);
    expect([...writer.files.keys()]).toEqual(['blobs/00000001.txt']);
    expect(writer.files.get('blobs/00000001.txt')).toEqual({ sha256: sha(data), bytes: 5 });
  });

  it('refuses to write the same logical file twice, so nothing is ever overwritten', async () => {
    await writeLogical('text.txt', Buffer.from('a'));
    await expect(writer.open('text.txt')).rejects.toBeInstanceOf(ExportInternalError);
    expect(fs.readFileSync(path.join(root, 'text.txt'), 'utf8')).toBe('a');
  });

  it('writeSmall refuses an oversize small file and a file that may be split', async () => {
    await expect(writer.writeSmall('book.json', 'x'.repeat(4097))).rejects.toBeInstanceOf(
      ExportInternalError,
    );
    await expect(
      writer.writeSmall('manuscript/0001__00000000/text.txt', 'x'),
    ).rejects.toBeInstanceOf(ExportInternalError);
  });

  it('abort closes files that are still open without finishing them', async () => {
    const file = await writer.open('text.txt');
    await file.write(Buffer.from('partial'));
    await writer.abort();
    expect(fs.readFileSync(path.join(root, 'text.txt.part-0001'), 'utf8')).toBe('partial');
  });
});

describe('JsonlWriter', () => {
  it('writes one line per record and splits a record that does not fit', async () => {
    const jsonl = new JsonlWriter(writer, 'foreshadows.jsonl');
    await jsonl.append({ id: 1, text: 'short' });
    await jsonl.append({
      id: 2,
      items: Array.from({ length: 200 }, (_, i) => ({ n: i, s: 'abcdefgh' })),
    });
    const info = await jsonl.close();
    expect(jsonl.count).toBe(2);
    const text = Buffer.concat(
      fs
        .readdirSync(root)
        .filter((n) => n.startsWith('foreshadows.jsonl'))
        .sort()
        .map((n) => fs.readFileSync(path.join(root, n))),
    ).toString('utf8');
    expect(Buffer.byteLength(text)).toBe(info.bytes);
    const lines = text.split('\n');
    expect(lines.pop()).toBe('');
    expect(lines.length).toBeGreaterThan(2);
    for (const line of lines) expect(Buffer.byteLength(line) + 1).toBeLessThanOrEqual(1024);
  });

  it('moves a long string to numbered side files', async () => {
    const jsonl = new JsonlWriter(writer, 'warnings.jsonl');
    await jsonl.append('w'.repeat(3000));
    await jsonl.append('v'.repeat(6000));
    await jsonl.close();
    expect(names()).toContain('blobs/00000001.txt');
    expect(names()).toContain('blobs/00000002.txt.part-0001');
    expect(fs.readFileSync(path.join(root, 'blobs/00000001.txt'), 'utf8')).toBe('w'.repeat(3000));
  });

  it('writes an empty file for a collection without records', async () => {
    const jsonl = new JsonlWriter(writer, 'snapshots.jsonl');
    expect(await jsonl.close()).toEqual({ bytes: 0, parts: 1 });
  });
});

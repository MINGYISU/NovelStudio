import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createHotBackup } from '../services/hot-backup.ts';
import { requestHotRestore } from '../services/hot-backup-restore.ts';
import { Harness, paragraphs } from '../test-support.ts';

const SCRIPTS = import.meta.dirname;
let h: Harness;
let out: string;

beforeEach(async () => {
  h = await new Harness().start();
  out = path.join(h.tmp, 'cold');
  fs.mkdirSync(out);
});
afterEach(async () => {
  await h.cleanup();
});

/** The one v2 backup folder inside `<out>/<book folder>/`. */
function backupFolderIn(out: string): string {
  const bookFolder = path.join(out, fs.readdirSync(out)[0]!);
  return path.join(bookFolder, fs.readdirSync(bookFolder)[0]!);
}

/** Runs a CLI script against a temp data dir; NODE_ENV=test means the real data dir is refused. */
function run(script: string, args: string[], dataDir = h.dataDir) {
  const result = spawnSync(
    process.execPath,
    ['--import', 'tsx', path.join(SCRIPTS, script), ...args],
    {
      env: { ...process.env, NODE_ENV: 'test', NOVEL_DATA_DIR: dataDir, HOME: h.home },
      encoding: 'utf8',
    },
  );
  return { code: result.status, out: result.stdout + result.stderr };
}

describe('cold backup CLI (COLD-07)', () => {
  it('exports a v2 folder, verifies it and restores it into a fresh data directory', async () => {
    const book = await h.createBook('CLI Novel');
    const node = await h.createNode(book.id, 'chapter', null, 'One');
    await h.saveContent(node.id, paragraphs('Hello from the command line.'), 0);
    h.store.db.pragma('wal_checkpoint(TRUNCATE)');

    const exported = run('cold-backup.ts', ['--book', book.id, '--out', out]);
    expect(exported.code, exported.out).toBe(0);
    const folder = backupFolderIn(out);
    expect(exported.out).toContain(folder);

    const verified = run('verify-cold.ts', [folder]);
    expect(verified.code, verified.out).toBe(0);
    expect(verified.out).toContain('checksum: ok');
    expect(verified.out).toContain('OK');

    const freshDir = path.join(h.tmp, 'fresh-data');
    const restored = run('restore-cold.ts', [folder, '--data-dir', freshDir], freshDir);
    expect(restored.code, restored.out).toBe(0);
    expect(restored.out).toContain('CLI Novel');
    expect(fs.existsSync(path.join(freshDir, 'novelstudio.db'))).toBe(true);

    // One changed letter: the folder no longer matches SHA256SUMS. Verify fails, restore asks for the flag.
    const text = path.join(
      folder,
      'manuscript',
      fs.readdirSync(path.join(folder, 'manuscript'))[0]!,
    );
    const file = path.join(text, 'text.txt');
    fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace('command line', 'command lime'));
    const failed = run('verify-cold.ts', [folder]);
    expect(failed.code).toBe(1);
    expect(failed.out).toContain('checksum: mismatch');
    const otherData = path.join(h.tmp, 'other-data');
    const refused = run('restore-cold.ts', [folder, '--data-dir', otherData]);
    expect(refused.code).toBe(1);
    expect(refused.out).toContain('--ignore-checksum');
    const forced = run(
      'restore-cold.ts',
      [folder, '--data-dir', otherData, '--ignore-checksum'],
      otherData,
    );
    expect(forced.code, forced.out).toBe(0);
    expect(forced.out).toContain('restored anyway');
  }, 90_000);

  it('still verifies and restores a v1 file (the format is read forever)', () => {
    const v1 = path.join(
      SCRIPTS,
      '../../../tests/fixtures/cold-backup-v1/2026-10-20_184909Z__The-Lantern-Road.novelstudio.json',
    );
    const verified = run('verify-cold.ts', [v1]);
    expect(verified.code, verified.out).toBe(0);
    expect(verified.out).toContain('OK');
    const freshDir = path.join(h.tmp, 'fresh-v1');
    const restored = run('restore-cold.ts', [v1, '--data-dir', freshDir], freshDir);
    expect(restored.code, restored.out).toBe(0);
    expect(restored.out).toContain('The Lantern Road');
  }, 60_000);

  it('refuses a folder that is not a backup, with exit code 1 and nothing restored', () => {
    const empty = path.join(h.tmp, 'empty');
    fs.mkdirSync(empty);
    const verified = run('verify-cold.ts', [empty]);
    expect(verified.code).toBe(1);
    expect(verified.out).toContain('manifest.json is missing');
    const freshDir = path.join(h.tmp, 'fresh-empty');
    const restored = run('restore-cold.ts', [empty, '--data-dir', freshDir], freshDir);
    expect(restored.code).toBe(1);
    expect(restored.out).toContain('INVALID_BACKUP');
  }, 60_000);

  it('fails clearly and writes nothing when the output folder is missing', async () => {
    await h.createBook('Nothing Written');
    const missing = path.join(h.tmp, 'unplugged', 'cold');
    const result = run('cold-backup.ts', ['--out', missing]);
    expect(result.code).toBe(1);
    expect(result.out).toContain('COLD_BACKUP_LOCATION_UNAVAILABLE');
    expect(fs.existsSync(path.join(h.tmp, 'unplugged'))).toBe(false);
  }, 60_000);

  it('refuses the real data directory when not in production', () => {
    const realish = path.join(h.home, 'Library', 'Application Support', 'NovelStudio');
    const result = run('cold-backup.ts', ['--out', out], realish);
    expect(result.code).toBe(1);
    expect(result.out).toContain('Refusing to start');
    expect(fs.existsSync(realish)).toBe(false);
  }, 60_000);
});

describe('scripts while a hot backup restore is pending (HOT-02)', () => {
  async function exportOne(): Promise<string> {
    const book = await h.createBook('Pending Novel');
    const exported = run('cold-backup.ts', ['--book', book.id, '--out', out]);
    expect(exported.code, exported.out).toBe(0);
    return backupFolderIn(out);
  }
  function stage(): void {
    const name = path.basename(createHotBackup(h.store.db, h.store.paths.backupsDir));
    requestHotRestore(h.store.db, h.store.paths, name);
  }
  const bookCount = () =>
    (h.store.db.prepare('SELECT COUNT(*) AS n FROM books').get() as { n: number }).n;

  it('restore:cold refuses with exit code 1 and inserts nothing', async () => {
    const file = await exportOne();
    stage();
    const before = bookCount();
    const refused = run('restore-cold.ts', [file]);
    expect(refused.code, refused.out).toBe(1);
    expect(refused.out).toContain('A hot backup restore is waiting for the next start.');
    expect(bookCount()).toBe(before);
    expect(fs.existsSync(path.join(h.dataDir, 'pending-restore.json'))).toBe(true);
  });

  it('seed:dev refuses with exit code 1', () => {
    stage();
    const refused = run('seed-dev.ts', []);
    expect(refused.code, refused.out).toBe(1);
    expect(refused.out).toContain('Restart NovelStudio (or cancel the restore in Settings) first.');
    expect(bookCount()).toBe(0);
  });

  it('backup:cold still runs and says what it backs up', async () => {
    await h.createBook('Still Backed Up');
    stage();
    const exported = run('cold-backup.ts', ['--out', out]);
    expect(exported.code, exported.out).toBe(0);
    expect(exported.out).toContain(
      'backs up the current database, not the one that will be restored',
    );
    expect(fs.existsSync(path.join(h.dataDir, 'pending-restore.json'))).toBe(true);
  });
});

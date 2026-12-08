import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { openDataStore, PendingRestoreError } from '../bootstrap.ts';
import { DataDirError } from '../config.ts';
import { ApiError } from '../errors.ts';
import { CHECKSUM_OVERRIDDEN_MESSAGE, restoreColdBackup } from '../services/cold-backup-restore.ts';
import { restoreColdBackupFolder } from '../services/cold-backup-v2-restore.ts';

// `npm run restore:cold -- <backup folder or file> [--data-dir <dir>] [--ignore-checksum]`
// A v2 backup folder or a v1 `.novelstudio.json` file. Restores as a NEW book. Works without the UI
// or the server. The same data-directory guard as the server applies: without NODE_ENV=production
// or --data-dir this uses ./.data-dev.
async function main(): Promise<void> {
  const { values, positionals } = parseArgs({
    options: { 'data-dir': { type: 'string' }, 'ignore-checksum': { type: 'boolean' } },
    allowPositionals: true,
  });
  const target = positionals[0];
  if (!target) {
    console.error(
      'Usage: npm run restore:cold -- <backup folder or file> [--data-dir <dir>] [--ignore-checksum]',
    );
    process.exit(2);
  }
  const isFolder = fs.statSync(target).isDirectory();
  // A v1 file is read whole; a v2 folder is read in place and never loaded as one piece.
  const bytes = isFolder ? null : fs.readFileSync(target);
  let expected: string | null = null;
  if (!isFolder) {
    try {
      const sidecar = fs.readFileSync(target + '.sha256', 'utf8');
      expected = /^([0-9a-f]{64})\b/i.exec(sidecar.trim())?.[1] ?? null;
    } catch {
      console.warn('No .sha256 file next to the backup; the checksum was not verified.');
    }
  }

  const dataDir = values['data-dir'];
  const store = openDataStore({
    env: dataDir ? { ...process.env, NOVEL_DATA_DIR: path.resolve(dataDir) } : process.env,
    // A book restored now would disappear when the pending hot restore is applied at the next start.
    refuseIfRestorePending: true,
    log: (msg, err) => console.error(msg, err),
  });
  try {
    const options = { expectedSha256: expected, ignoreChecksum: values['ignore-checksum'] };
    const result = bytes
      ? restoreColdBackup(store.db, store.paths, bytes, options)
      : await restoreColdBackupFolder(store.db, store.paths, path.resolve(target), options);
    console.log(`Restored "${result.book.title}" (${result.book.id}) into ${store.paths.dataDir}`);
    if (result.remapped) console.log('Some ids already existed, so every id was regenerated.');
    if (result.checksumOverridden) console.warn(`  warning: ${CHECKSUM_OVERRIDDEN_MESSAGE}`);
    for (const w of result.warnings) console.warn(`  warning: ${w}`);
  } finally {
    store.close();
  }
}

main().catch((err: unknown) => {
  if (err instanceof ApiError) {
    console.error(`${err.message} (${err.code})`);
    if (err.code === 'CHECKSUM_MISMATCH') console.error('Use --ignore-checksum to restore anyway.');
  } else {
    console.error(
      err instanceof DataDirError || err instanceof PendingRestoreError ? err.message : err,
    );
  }
  process.exit(1);
});

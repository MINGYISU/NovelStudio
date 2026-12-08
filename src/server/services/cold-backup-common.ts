import fs from 'node:fs';
import path from 'node:path';
import { bookFolderSuffix } from '../../shared/cold-backup.ts';
import { readConfig, writeConfig, type DataPaths } from '../config.ts';
import type { Db } from '../db/connection.ts';
import type { LocationContext } from './cold-backup-location.ts';

// Shared by the v1 writer (cold-backup.ts) and the v2 writer (cold-backup-v2-export.ts), so
// neither imports the other's module back.

export interface ColdBackupContext extends LocationContext {
  db: Db;
  paths: DataPaths;
  now?: () => Date;
  /** Ceiling for a book's image files (IMG-14); tests lower it. */
  maxImageBytes?: number;
}

export function readAppVersion(repoRoot: string): string {
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(repoRoot, 'package.json'), 'utf8')) as {
      version?: unknown;
    };
    return typeof pkg.version === 'string' ? pkg.version : '0.0.0';
  } catch {
    return '0.0.0';
  }
}

export function parseJsonObject(text: string): Record<string, unknown> | null {
  try {
    const parsed: unknown = JSON.parse(text);
    return typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

export function findBookFolder(base: string, bookId: string): string | null {
  const suffix = bookFolderSuffix(bookId);
  const match = fs
    .readdirSync(base, { withFileTypes: true })
    .filter((e) => e.isDirectory() && e.name.endsWith(suffix))
    .map((e) => e.name)
    .sort()[0];
  return match ? path.join(base, match) : null;
}

/** The backup itself already succeeded; a failure to remember it only costs the reminder badge. */
export function recordColdBackupLast(
  ctx: Pick<ColdBackupContext, 'paths'>,
  bookId: string,
  at: Date,
  file: string,
  warnings: string[],
): void {
  try {
    const config = readConfig(ctx.paths.dataDir);
    writeConfig(ctx.paths.dataDir, {
      ...config,
      coldBackup: {
        ...config.coldBackup,
        last: { ...config.coldBackup.last, [bookId]: { at: at.toISOString(), file } },
      },
    });
  } catch {
    warnings.push('The backup was written, but the backup time could not be saved to config.json.');
  }
}

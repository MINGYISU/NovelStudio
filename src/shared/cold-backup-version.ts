import { COLD_BACKUP_FORMAT, COLD_BACKUP_VERSION } from './schemas/cold-backup.ts';
import { COLD_BACKUP_V2_VERSION } from './cold-backup-v2-paths.ts';

export type VersionDispatch =
  | { ok: true; version: 1 | 2 }
  | { ok: false; reason: 'not-a-backup' | 'no-version' | 'unsupported'; formatVersion?: number };

/**
 * Chooses the reader from the top-level `format` and `formatVersion` of a v1 file or a v2
 * `manifest.json`, before anything is validated or written. A newer version is refused here
 * (UNSUPPORTED_FORMAT_VERSION), never guessed at.
 */
export function dispatchColdBackupVersion(header: unknown): VersionDispatch {
  if (typeof header !== 'object' || header === null || Array.isArray(header)) {
    return { ok: false, reason: 'not-a-backup' };
  }
  const { format, formatVersion } = header as { format?: unknown; formatVersion?: unknown };
  if (format !== COLD_BACKUP_FORMAT) return { ok: false, reason: 'not-a-backup' };
  if (typeof formatVersion !== 'number' || !Number.isInteger(formatVersion) || formatVersion < 1) {
    return { ok: false, reason: 'no-version' };
  }
  if (formatVersion === COLD_BACKUP_VERSION) return { ok: true, version: 1 };
  if (formatVersion === COLD_BACKUP_V2_VERSION) return { ok: true, version: 2 };
  return { ok: false, reason: 'unsupported', formatVersion };
}

import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { COLD_BACKUP_README } from '../shared/cold-backup.ts';
import type { ColdBackupDoc } from '../shared/schemas/cold-backup.ts';
import { getMapRawData } from './repos/maps.ts';
import { verifyColdBackup } from './services/cold-backup.ts';
import { parseColdBackup, restoreColdBackup } from './services/cold-backup-restore.ts';
import { Harness } from './test-support.ts';

/**
 * A real v1 export, captured with the v1 exporter (M12 group A0) and made of invented text only.
 * COLD_BACKUP_FORMAT §8: old versions stay importable forever, so this file must never be regenerated.
 */
const FIXTURE_DIR = path.resolve(import.meta.dirname, '../../tests/fixtures/cold-backup-v1');
const FILE = path.join(FIXTURE_DIR, '2026-10-20_184909Z__The-Lantern-Road.novelstudio.json');

let h: Harness;
beforeEach(async () => {
  h = await new Harness().start();
});
afterEach(async () => {
  await h.cleanup();
});

describe('v1 fixture (M12 A0)', () => {
  it('verifies with its sidecar checksum', () => {
    expect(verifyColdBackup(FILE)).toMatchObject({ ok: true, checksum: 'ok', problems: [] });
  });

  it('covers every kind of data v2 must carry over', () => {
    const doc = JSON.parse(fs.readFileSync(FILE, 'utf8')) as ColdBackupDoc;
    expect(doc._readme).toBe(COLD_BACKUP_README);
    expect(doc.formatVersion).toBe(1);
    expect(doc.stats).toMatchObject({
      sections: 5,
      trashedSections: 3,
      codexEntries: 3,
      maps: 2,
      foreshadows: 2,
      assets: 4,
      snapshots: 1,
    });
    expect(doc.maps.map((m) => 'rawData' in m)).toEqual([true, false]);
    const text = JSON.stringify(doc);
    expect(text).toContain('"type":"foreshadowAnchor"');
    expect(text).toContain('"type":"image"');
    expect(text).toContain('"headerAssetId":"');
  });

  it('restores into an empty data directory with the ids it has, keeping the unreadable map as stored', () => {
    const bytes = fs.readFileSync(FILE);
    const doc = parseColdBackup(bytes);
    const result = restoreColdBackup(h.store.db, h.store.paths, bytes, {
      expectedSha256: fs.readFileSync(`${FILE}.sha256`, 'utf8').split(' ')[0],
    });
    expect(result.remapped).toBe(false);
    expect(result.book.id).toBe(doc.book.id);
    const rawMap = doc.maps.find((m) => m.rawData !== undefined)!;
    expect(getMapRawData(h.store.db, rawMap.id)).toBe(rawMap.rawData);
  });

  it('restores again as a second book by regenerating every id', () => {
    const bytes = fs.readFileSync(FILE);
    restoreColdBackup(h.store.db, h.store.paths, bytes);
    const second = restoreColdBackup(h.store.db, h.store.paths, bytes);
    expect(second.remapped).toBe(true);
    expect(second.book.id).not.toBe(parseColdBackup(bytes).book.id);
  });
});

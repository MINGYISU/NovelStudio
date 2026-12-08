import { describe, expect, it } from 'vitest';
import { dispatchColdBackupVersion } from './cold-backup-version.ts';

const header = (formatVersion: unknown) => ({ format: 'novelstudio.cold-backup', formatVersion });

describe('dispatchColdBackupVersion', () => {
  it('sends a v1 file and a v2 manifest to their readers', () => {
    expect(dispatchColdBackupVersion(header(1))).toEqual({ ok: true, version: 1 });
    expect(dispatchColdBackupVersion(header(2))).toEqual({ ok: true, version: 2 });
  });

  it('refuses a newer version before anything else happens', () => {
    expect(dispatchColdBackupVersion(header(3))).toEqual({
      ok: false,
      reason: 'unsupported',
      formatVersion: 3,
    });
    expect(dispatchColdBackupVersion(header(99))).toMatchObject({ reason: 'unsupported' });
  });

  it.each([
    ['null', null],
    ['an array', []],
    ['text', 'novelstudio.cold-backup'],
    ['another format', { format: 'other', formatVersion: 1 }],
    ['no format', { formatVersion: 1 }],
  ])('refuses %s as not a backup', (_name, value) => {
    expect(dispatchColdBackupVersion(value)).toEqual({ ok: false, reason: 'not-a-backup' });
  });

  it.each([
    ['no version', { format: 'novelstudio.cold-backup' }],
    ['a text version', header('2')],
    ['version 0', header(0)],
    ['a fractional version', header(1.5)],
    ['a negative version', header(-1)],
  ])('refuses %s', (_name, value) => {
    expect(dispatchColdBackupVersion(value)).toEqual({ ok: false, reason: 'no-version' });
  });
});

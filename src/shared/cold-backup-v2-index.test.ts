import { describe, expect, it } from 'vitest';
import { buildIndexPages, prettyJson } from './cold-backup-v2-index.ts';
import { DEFAULT_V2_LIMITS, MIN_V2_LIMITS } from './cold-backup-v2-paths.ts';
import { utf8Length } from './cold-backup-v2-records.ts';

const entry = (n: number, title = `Section ${n}`) => ({
  id: `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`,
  depth: 0,
  kind: 'chapter',
  displayTitle: title,
  dir: `${String(n).padStart(4, '0')}__00000000`,
});

interface Page {
  page: number;
  entries: unknown[];
  next: { bytes: number; parts: number } | null;
}

describe('prettyJson', () => {
  it('is two-space JSON with one final newline', () => {
    expect(prettyJson({ a: [1] })).toBe('{\n  "a": [\n    1\n  ]\n}\n');
  });
});

describe('buildIndexPages', () => {
  it('writes an empty collection as one page without entries', () => {
    const pages = buildIndexPages('manuscript', [], DEFAULT_V2_LIMITS);
    expect(pages).toHaveLength(1);
    expect(pages[0]!.path).toBe('manuscript/index.json');
    expect(JSON.parse(pages[0]!.text)).toEqual({ page: 1, entries: [], next: null });
  });

  it('keeps everything on one page under the default limits', () => {
    const entries = Array.from({ length: 300 }, (_, i) => entry(i + 1));
    const pages = buildIndexPages('trash', entries, DEFAULT_V2_LIMITS);
    expect(pages.map((p) => p.path)).toEqual(['trash/index.json']);
  });

  it('starts a new page after maxIndexEntries entries', () => {
    const entries = Array.from({ length: 5 }, (_, i) => entry(i + 1));
    const pages = buildIndexPages('maps', entries, { ...DEFAULT_V2_LIMITS, maxIndexEntries: 2 });
    expect(pages.map((p) => p.path)).toEqual([
      'maps/index.json',
      'maps/index-0002.json',
      'maps/index-0003.json',
    ]);
    const parsed = pages.map((p) => JSON.parse(p.text) as Page);
    expect(parsed.map((p) => p.entries.length)).toEqual([2, 2, 1]);
    expect(parsed.map((p) => p.page)).toEqual([1, 2, 3]);
  });

  it('names the size of the next page exactly, and the last page has no next', () => {
    const entries = Array.from({ length: 9 }, (_, i) => entry(i + 1));
    const pages = buildIndexPages('images', entries, { ...DEFAULT_V2_LIMITS, maxIndexEntries: 2 });
    const parsed = pages.map((p) => JSON.parse(p.text) as Page);
    parsed.forEach((page, i) => {
      if (i === pages.length - 1) expect(page.next).toBeNull();
      else expect(page.next).toEqual({ bytes: pages[i + 1]!.bytes, parts: 1 });
    });
    for (const p of pages) expect(p.bytes).toBe(utf8Length(p.text));
  });

  it('also starts a new page when the next entry would not fit the file size limit', () => {
    const limits = {
      ...MIN_V2_LIMITS,
      maxFileBytes: 4096,
      maxRecordBytes: 1024,
      maxIndexEntries: 5000,
    };
    const entries = Array.from({ length: 60 }, (_, i) => entry(i + 1, 'x'.repeat(100)));
    const pages = buildIndexPages('manuscript', entries, limits);
    expect(pages.length).toBeGreaterThan(1);
    for (const p of pages) expect(p.bytes).toBeLessThanOrEqual(4096);
    const all = pages.flatMap((p) => (JSON.parse(p.text) as Page).entries);
    expect(all).toEqual(entries);
  });

  it('keeps entry order and counts across pages for many random sizes', () => {
    const limits = {
      ...MIN_V2_LIMITS,
      maxFileBytes: 4096,
      maxRecordBytes: 1024,
      maxIndexEntries: 7,
    };
    for (const length of [0, 1, 6, 7, 8, 50, 200]) {
      const entries = Array.from({ length }, (_, i) => entry(i + 1, 'é'.repeat(i % 40)));
      const pages = buildIndexPages('manuscript', entries, limits);
      expect(pages.flatMap((p) => (JSON.parse(p.text) as Page).entries)).toEqual(entries);
      for (const p of pages) {
        expect(p.bytes).toBeLessThanOrEqual(4096);
        expect((JSON.parse(p.text) as Page).entries.length).toBeLessThanOrEqual(7);
      }
    }
  });

  it('refuses an entry that cannot fit any page instead of writing an oversize file', () => {
    expect(() =>
      buildIndexPages('manuscript', [entry(1, 'x'.repeat(5000))], {
        ...MIN_V2_LIMITS,
        maxFileBytes: 4096,
      }),
    ).toThrow(RangeError);
  });
});

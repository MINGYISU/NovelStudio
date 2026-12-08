import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  contentFormOf,
  contentFromRecords,
  contentRecords,
  entryDirsProblem,
  imageIndexPageSchema,
  indexPageSchema,
  limitsSchema,
  manifestSchema,
  mapFileSchema,
  sectionDepthsProblem,
  sectionFileSchema,
  sectionIndexPageSchema,
} from './cold-backup-v2.ts';

const ROOT = path.resolve(
  import.meta.dirname,
  '../../../tests/fixtures/cold-backup-v2/ordinary/2026-10-20_184909Z__The-Lantern-Road.novelstudio',
);
const load = (relative: string): unknown =>
  JSON.parse(fs.readFileSync(path.join(ROOT, relative), 'utf8'));

const REMOVE = Symbol('remove');

/**
 * A deep copy of `value` with the node at `pathToChange` (dot-separated keys and array positions)
 * replaced, or removed with `REMOVE`.
 */
function changed(value: unknown, pathToChange: string, replacement: unknown): unknown {
  const copy = structuredClone(value);
  const steps = pathToChange.split('.');
  const last = steps.pop()!;
  let parent = copy as Record<string, unknown>;
  for (const step of steps) parent = parent[step] as Record<string, unknown>;
  if (replacement === REMOVE) delete parent[last];
  else parent[last] = replacement;
  return copy;
}

type Case = [name: string, path: string, replacement: unknown];

describe('manifest', () => {
  const manifest = load('manifest.json');

  it('accepts the golden manifest', () => {
    expect(manifestSchema.safeParse(manifest).success).toBe(true);
  });

  it.each<Case>([
    ['another format', 'format', 'something.else'],
    ['version 1', 'formatVersion', 1],
    ['version 3', 'formatVersion', 3],
    ['no limits', 'limits', REMOVE],
    ['a file limit above 64 MiB', 'limits.maxFileBytes', 67_108_865],
    ['a file limit below the minimum', 'limits.maxFileBytes', 100],
    ['a record limit above 8 MiB', 'limits.maxRecordBytes', 8_388_609],
    ['records larger than files', 'limits.maxRecordBytes', 67_108_864],
    ['no index entries per page', 'limits.maxIndexEntries', 0],
    ['a negative size', 'files.book.bytes', -1],
    ['zero parts', 'files.book.parts', 0],
    ['no first manuscript page', 'files.manuscript', REMOVE],
    ['no inventory pages', 'files.inventoryPages', 0],
    ['a missing stat', 'stats.maps', REMOVE],
    ['snapshotsIncluded not a boolean', 'snapshotsIncluded', 'yes'],
  ])('rejects %s', (_name, pathToChange, replacement) => {
    expect(manifestSchema.safeParse(changed(manifest, pathToChange, replacement)).success).toBe(
      false,
    );
  });

  it('accepts the small limits the split golden fixture declares', () => {
    expect(
      limitsSchema.safeParse({ maxFileBytes: 4096, maxRecordBytes: 1024, maxIndexEntries: 2 })
        .success,
    ).toBe(true);
  });
});

describe('index pages', () => {
  const sections = load('manuscript/index.json');
  const images = load('images/index.json');

  it('accepts the golden pages', () => {
    expect(sectionIndexPageSchema.safeParse(sections).success).toBe(true);
    expect(imageIndexPageSchema.safeParse(images).success).toBe(true);
  });

  it.each<Case>([
    ['a page number of 0', 'page', 0],
    ['a missing next', 'next', REMOVE],
    ['an entry without an id', 'entries.0.id', REMOVE],
    ['an id that is not a UUID', 'entries.0.id', 'not-a-uuid'],
    ['a negative depth', 'entries.0.depth', -1],
    ['an unknown kind', 'entries.0.kind', 'novel'],
    ['a folder name with a path in it', 'entries.0.dir', '../0001__22290e80'],
    ['a folder name with capital letters', 'entries.0.dir', '0001__22290E80'],
  ])('rejects a section page with %s', (_name, pathToChange, replacement) => {
    expect(
      sectionIndexPageSchema.safeParse(changed(sections, pathToChange, replacement)).success,
    ).toBe(false);
  });

  it.each<Case>([
    ['a hash that is not hex', 'entries.0.sha256', 'z'.repeat(64)],
    ['an uppercase hash', 'entries.0.sha256', 'A'.repeat(64)],
    ['an SVG', 'entries.0.mime', 'image/svg+xml'],
    ['no file info', 'entries.0.file', REMOVE],
  ])('rejects an image page with %s', (_name, pathToChange, replacement) => {
    expect(imageIndexPageSchema.safeParse(changed(images, pathToChange, replacement)).success).toBe(
      false,
    );
  });

  it('builds a page schema for any entry schema', () => {
    const schema = indexPageSchema(sectionIndexPageSchema.shape.entries.element);
    expect(schema.safeParse(sections).success).toBe(true);
  });
});

describe('section.json and map.json', () => {
  const section = load('manuscript/0003__26363a5c/section.json');
  const trashed = load('trash/0001__6d6fd2f3/section.json');
  const map = load('maps/0001__834d26e9/map.json');

  it('accepts golden files, with and without a trash stamp', () => {
    expect(sectionFileSchema.safeParse(section).success).toBe(true);
    expect(sectionFileSchema.parse(trashed)).toMatchObject({
      originalParentId: expect.any(String),
    });
    expect(mapFileSchema.safeParse(map).success).toBe(true);
  });

  it('allows a section without readable formatted text, with no content form', () => {
    const unreadable = changed(changed(section, 'content', null), 'contentForm', null);
    expect(sectionFileSchema.safeParse(unreadable).success).toBe(true);
  });

  it('requires the content form exactly when there is content', () => {
    expect(sectionFileSchema.safeParse(changed(section, 'content', null)).success).toBe(false);
    expect(sectionFileSchema.safeParse(changed(section, 'contentForm', null)).success).toBe(false);
    expect(sectionFileSchema.safeParse(changed(section, 'contentForm', 'other')).success).toBe(
      false,
    );
    expect(sectionFileSchema.safeParse(changed(section, 'contentForm', 'whole')).success).toBe(
      true,
    );
  });

  it.each<Case>([
    ['no text file info', 'text', REMOVE],
    ['a header asset that is not a UUID', 'headerAssetId', 'nope'],
    ['a status that does not exist', 'status', 'published'],
    ['a negative word count', 'wordCount', -1],
    ['a content size with zero parts', 'content', { bytes: 1, parts: 0 }],
  ])('rejects a section with %s', (_name, pathToChange, replacement) => {
    expect(sectionFileSchema.safeParse(changed(section, pathToChange, replacement)).success).toBe(
      false,
    );
  });

  it.each<Case>([
    ['no node file', 'nodes', REMOVE],
    ['no view', 'view', REMOVE],
    ['an id that is not a UUID', 'id', '1'],
  ])('rejects a map with %s', (_name, pathToChange, replacement) => {
    expect(mapFileSchema.safeParse(changed(map, pathToChange, replacement)).success).toBe(false);
  });
});

describe('structure checks', () => {
  const id = '3c9e1a2f-7d2e-4b8a-9c11-0a5b6e7f8d90';

  it('accepts a pre-order list of depths', () => {
    expect(sectionDepthsProblem([])).toBeNull();
    expect(
      sectionDepthsProblem([{ depth: 0 }, { depth: 1 }, { depth: 2 }, { depth: 1 }, { depth: 0 }]),
    ).toBeNull();
  });

  it.each([
    ['a list that does not start at the top', [{ depth: 1 }]],
    ['a jump of two levels', [{ depth: 0 }, { depth: 2 }]],
  ])('rejects %s', (_name, entries) => {
    expect(sectionDepthsProblem(entries)).not.toBeNull();
  });

  it('requires every folder name to be the derived one', () => {
    expect(entryDirsProblem([{ id, dir: '0001__3c9e1a2f' }])).toBeNull();
    expect(entryDirsProblem([{ id, dir: '0002__3c9e1a2f' }])).not.toBeNull();
    expect(entryDirsProblem([{ id, dir: '0001__ffffffff' }])).not.toBeNull();
    expect(entryDirsProblem([{ id: id.toUpperCase(), dir: '0001__3c9e1a2f' }])).toBeNull();
  });
});

describe('content form', () => {
  const block = { type: 'paragraph', content: [{ type: 'text', text: '她没有抬头。' }] };

  it('cuts a document of exactly the editor shape into blocks', () => {
    const doc = { type: 'doc', content: [block, block] };
    expect(contentFormOf(doc)).toBe('blocks');
    expect(contentRecords(doc)).toEqual([block, block]);
    expect(contentFromRecords('blocks', contentRecords(doc))).toEqual(doc);
    expect(contentFormOf({ type: 'doc', content: [] })).toBe('blocks');
  });

  it.each([
    ['a document with another key', { type: 'doc', content: [block], attrs: { legacy: true } }],
    ['a document without content', { type: 'doc' }],
    ['content that is not a list', { type: 'doc', content: 'text' }],
    ['another root type', { type: 'paragraph', content: [block] }],
    ['an object without a type', { text: 'loose' }],
  ])('keeps %s whole, so it reads back unchanged', (_name, stored) => {
    expect(contentFormOf(stored)).toBe('whole');
    expect(contentRecords(stored)).toEqual([stored]);
    expect(contentFromRecords('whole', contentRecords(stored))).toEqual(stored);
  });

  it('refuses whole content that is not exactly one object', () => {
    expect(contentFromRecords('whole', [])).toBeNull();
    expect(contentFromRecords('whole', [{}, {}])).toBeNull();
    expect(contentFromRecords('whole', ['text'])).toBeNull();
    expect(contentFromRecords('whole', [[1]])).toBeNull();
  });
});

import { describe, expect, it } from 'vitest';
import {
  JsonlLineReader,
  readRecords,
  RecordFormatError,
  RecordTooLargeError,
  resolveMarkers,
  splitRecord,
  utf8Length,
  type BlobRef,
} from './cold-backup-v2-records.ts';

const encoder = new TextEncoder();

/** Collects side files so a test can read them back. */
function blobStore() {
  const blobs: string[] = [];
  return {
    blobs,
    /** Side files are numbered from 1, as in a backup. */
    alloc: (text: string) => blobs.push(text),
    load: (ref: BlobRef) => blobs[ref.id - 1]!,
  };
}

function roundTrip(record: unknown, maxRecordBytes: number, maxFileBytes = 4096) {
  const store = blobStore();
  const lines = splitRecord(record, { maxRecordBytes, maxFileBytes, allocBlob: store.alloc });
  for (const line of lines) {
    expect(utf8Length(line) + 1).toBeLessThanOrEqual(maxRecordBytes);
    expect(line).not.toContain('\n');
  }
  const back = [...readRecords(lines, store.load)];
  return { lines, back, store };
}

describe('utf8Length', () => {
  it.each(['', 'abc', 'é', '她没有抬头', '😀', 'a😀b', '\ud800', 'x\udc00y'])(
    'matches TextEncoder for %j',
    (s) => {
      // A lone surrogate is encoded as U+FFFD (3 bytes) by TextEncoder.
      expect(utf8Length(s)).toBe(encoder.encode(s).length);
    },
  );
});

describe('splitRecord / readRecords', () => {
  it('writes a record that fits as one line', () => {
    const record = { id: 'a', text: '她没有抬头。' };
    const { lines, back, store } = roundTrip(record, 256);
    expect(lines).toEqual([JSON.stringify(record)]);
    expect(back).toEqual([record]);
    expect(store.blobs).toEqual([]);
  });

  it('moves one very long string to a side file and reads it back', () => {
    const text = '长'.repeat(500);
    const record = { id: 'entry', title: 'Lin Yao', fields: [{ key: 'background', value: text }] };
    const { lines, back, store } = roundTrip(record, 600);
    expect(lines).toHaveLength(1);
    expect(store.blobs).toEqual([text]);
    expect(lines[0]).toContain('"$blob"');
    expect(lines[0]).toContain(`"bytes":${utf8Length(text)}`);
    expect(back).toEqual([record]);
  });

  it('records the number of parts a side file needs', () => {
    const text = 'x'.repeat(2000);
    const { lines } = roundTrip({ text }, 512, 700);
    const ref = JSON.parse(lines[0]!).text.$blob as BlobRef;
    expect(ref).toEqual({ id: 1, bytes: 2000, parts: 3 });
  });

  it('continues a long array in the next records', () => {
    const occurrences = Array.from({ length: 40 }, (_, i) => ({ id: `o${i}`, role: 'hint' }));
    const record = { id: 'thread', title: 'Compass', occurrences };
    const { lines, back } = roundTrip(record, 300);
    expect(lines.length).toBeGreaterThan(2);
    expect(JSON.parse(lines[0]!)).toMatchObject({ id: 'thread' });
    expect(JSON.parse(lines[1]!)).toHaveProperty('$cont.path', ['occurrences']);
    expect(back).toEqual([record]);
  });

  it('splits an item that is itself too large, at a deeper path', () => {
    const inner = Array.from({ length: 30 }, (_, i) => ({ n: i, label: `item ${i}` }));
    const record = {
      id: 'x',
      blocks: [
        { type: 'paragraph', content: [{ type: 'text', text: 'short' }] },
        { type: 'list', items: inner },
        { type: 'paragraph', content: [{ type: 'text', text: 'end' }] },
      ],
    };
    const { lines, back } = roundTrip(record, 280);
    expect(lines.some((l) => l.includes('"path":["blocks",1,"items"]'))).toBe(true);
    expect(back).toEqual([record]);
  });

  it('combines side files and continuations for a record with both', () => {
    const record = {
      id: 'snapshot',
      content: {
        type: 'doc',
        content: Array.from({ length: 20 }, (_, i) => ({
          type: 'paragraph',
          content: [{ type: 'text', text: i === 7 ? '字'.repeat(400) : `Paragraph ${i}.` }],
        })),
      },
    };
    const { back, store } = roundTrip(record, 400);
    expect(store.blobs).toHaveLength(1);
    expect(back).toEqual([record]);
  });

  it('survives objects that look like markers', () => {
    const record = {
      a: { $blob: { id: 1, bytes: 2, parts: 1 } },
      b: { $cont: { path: [], items: [] } },
      c: [{ $blob: 'x' }],
    };
    const { back, lines } = roundTrip(record, 4096);
    expect(back).toEqual([record]);
    expect(lines[0]).toContain('literal');
  });

  it('survives marker-like objects inside a split record', () => {
    const record = {
      list: Array.from({ length: 30 }, (_, i) =>
        i === 3 ? { $cont: { path: [], items: [1] } } : { i },
      ),
    };
    const { back } = roundTrip(record, 256);
    expect(back).toEqual([record]);
  });

  it('keeps several records apart when one of them continues', () => {
    const store = blobStore();
    const first = splitRecord(
      { id: 1, list: Array.from({ length: 30 }, (_, i) => ({ i })) },
      { maxRecordBytes: 256, maxFileBytes: 4096, allocBlob: store.alloc },
    );
    const second = splitRecord(
      { id: 2, list: [] },
      { maxRecordBytes: 256, maxFileBytes: 4096, allocBlob: store.alloc },
    );
    const back = [...readRecords([...first, ...second], store.load)] as {
      id: number;
      list: unknown[];
    }[];
    expect(back.map((r) => [r.id, r.list.length])).toEqual([
      [1, 30],
      [2, 0],
    ]);
  });

  it('reproduces random records exactly at tiny limits', () => {
    let seed = 12345;
    const random = () => {
      seed = (seed * 1_103_515_245 + 12_345) & 0x7fffffff;
      return seed / 0x7fffffff;
    };
    const words = [
      '雨',
      '她没有抬头',
      'The needle shook',
      '😀',
      'é',
      'x'.repeat(90),
      '字'.repeat(60),
    ];
    const value = (depth: number): unknown => {
      const roll = random();
      if (depth > 3 || roll < 0.35)
        return words[Math.floor(random() * words.length)]!.repeat(1 + Math.floor(random() * 3));
      if (roll < 0.5) return Math.floor(random() * 1000);
      if (roll < 0.75)
        return Array.from({ length: Math.floor(random() * 12) }, () => value(depth + 1));
      const obj: Record<string, unknown> = {};
      for (let i = 0; i < 1 + Math.floor(random() * 4); i++) obj[`k${i}`] = value(depth + 1);
      return obj;
    };
    for (let n = 0; n < 200; n++) {
      const record = { id: n, data: value(0), more: value(1) };
      const store = blobStore();
      let lines: string[];
      try {
        lines = splitRecord(record, {
          maxRecordBytes: 300,
          maxFileBytes: 4096,
          allocBlob: store.alloc,
        });
      } catch (err) {
        // Only a record with a huge object of scalar keys has nothing to continue.
        expect(err).toBeInstanceOf(RecordTooLargeError);
        continue;
      }
      for (const line of lines) expect(utf8Length(line) + 1).toBeLessThanOrEqual(300);
      expect([...readRecords(lines, store.load)]).toEqual([record]);
    }
  });

  it('keeps a "__proto__" key, whether the record fits or is split', () => {
    const small = JSON.parse('{"attrs":{"__proto__":{"x":1},"ok":2}}') as unknown;
    expect(roundTrip(small, 4096).back).toEqual([small]);
    expect(roundTrip(small, 4096).lines[0]).toContain('"__proto__"');
    const large = JSON.parse(
      `{"__proto__":"kept","list":[${Array.from({ length: 30 }, (_, i) => `{"__proto__":${i}}`).join(',')}]}`,
    ) as unknown;
    const { back, lines } = roundTrip(large, 256);
    expect(lines.length).toBeGreaterThan(1);
    expect(JSON.stringify(back[0])).toBe(JSON.stringify(large));
  });

  it('splits a long array inside an object that looks like a marker, and reads it back', () => {
    const record = {
      box: { $cont: { path: [], items: Array.from({ length: 40 }, (_, i) => ({ i })) } },
    };
    const { back, lines } = roundTrip(record, 256);
    expect(lines.length).toBeGreaterThan(1);
    expect(back).toEqual([record]);
  });

  it('says so when a record cannot be split, instead of writing an oversized line', () => {
    const wide: Record<string, number> = {};
    for (let i = 0; i < 200; i++) wide[`key${i}`] = i;
    expect(() =>
      splitRecord(wide, { maxRecordBytes: 256, maxFileBytes: 4096, allocBlob: () => 1 }),
    ).toThrow(RecordTooLargeError);
  });
});

describe('readRecords errors', () => {
  const load = () => 'x';

  it('refuses a continuation with nothing before it', () => {
    expect(() => [...readRecords(['{"$cont":{"path":[],"items":[]}}'], load)]).toThrow(
      RecordFormatError,
    );
  });

  it.each([
    ['not json', '{oops'],
    ['a path that does not exist', '{"$cont":{"path":["missing"],"items":[1]}}'],
    ['a path that is not an array', '{"$cont":{"path":["id"],"items":[1]}}'],
    ['a path with a bad step', '{"$cont":{"path":[-1],"items":[1]}}'],
    ['a path through an inherited property', '{"$cont":{"path":["constructor"],"items":[1]}}'],
    ['items that are not an array', '{"$cont":{"path":["list"],"items":1}}'],
  ])('refuses %s', (_name, line) => {
    expect(() => [...readRecords(['{"id":"a","list":[]}', line], load)]).toThrow(RecordFormatError);
  });

  it('refuses a malformed side-file reference', () => {
    expect(() => resolveMarkers({ a: { $blob: { id: 'x' } } }, load)).toThrow(RecordFormatError);
    expect(() => resolveMarkers({ a: { $blob: { id: 0, bytes: 1, parts: 1 } } }, load)).toThrow(
      RecordFormatError,
    );
    expect(() => resolveMarkers({ a: { $blob: { id: 1, bytes: 1, parts: 0 } } }, load)).toThrow(
      RecordFormatError,
    );
  });
});

describe('JsonlLineReader', () => {
  const bytes = (text: string) => encoder.encode(text);

  function readAll(chunks: Uint8Array[], max = 1024): string[] {
    const reader = new JsonlLineReader(max);
    const lines = chunks.flatMap((c) => reader.push(c));
    reader.finish();
    return lines;
  }

  it('reads lines however the bytes are chunked, even inside a multi-byte character', () => {
    const all = bytes('{"t":"她没有抬头。😀"}\n{"t":"é"}\n{"n":1}\n');
    const expected = ['{"t":"她没有抬头。😀"}', '{"t":"é"}', '{"n":1}'];
    for (let size = 1; size <= all.length; size++) {
      const chunks: Uint8Array[] = [];
      for (let i = 0; i < all.length; i += size) chunks.push(all.subarray(i, i + size));
      expect(readAll(chunks)).toEqual(expected);
    }
  });

  it('reads a file split into parts exactly like the whole file', () => {
    const lines = Array.from({ length: 12 }, (_, i) =>
      JSON.stringify({ i, text: '字'.repeat(i + 3) }),
    );
    const whole = bytes(lines.map((l) => `${l}\n`).join(''));
    // Parts of 50 bytes cut records and characters in arbitrary places.
    const parts: Uint8Array[] = [];
    for (let i = 0; i < whole.length; i += 50) parts.push(whole.subarray(i, i + 50));
    expect(parts.length).toBeGreaterThan(5);
    expect(readAll(parts)).toEqual(lines);
  });

  it('reads nothing from an empty file', () => {
    expect(readAll([])).toEqual([]);
    expect(readAll([new Uint8Array()])).toEqual([]);
  });

  it('refuses a record over the limit, even when it arrives in pieces', () => {
    const reader = new JsonlLineReader(20);
    expect(() => {
      reader.push(bytes('{"a":"1234567"'));
      reader.push(bytes(',"b":"1234567"}\n'));
    }).toThrow(RecordFormatError);
  });

  it('accepts a record of exactly the limit, newline included', () => {
    const line = 'x'.repeat(19);
    expect(readAll([bytes(`${line}\n`)], 20)).toEqual([line]);
    expect(() => readAll([bytes(`${line}y\n`)], 20)).toThrow(RecordFormatError);
  });

  it.each([
    ['a blank line', '{"a":1}\n\n{"b":2}\n'],
    ['a last record without a newline', '{"a":1}\n{"b":2}'],
  ])('refuses %s', (_name, text) => {
    expect(() => readAll([bytes(text)])).toThrow(RecordFormatError);
  });

  it('refuses invalid UTF-8', () => {
    expect(() => readAll([new Uint8Array([0x7b, 0xff, 0x7d, 0x0a])])).toThrow(RecordFormatError);
  });
});

describe('large continuations (Codex review #9)', () => {
  it('appends a continuation of half a million items without overflowing the call stack', () => {
    const items = Array.from({ length: 500_000 }, (_, i) => i % 10);
    const lines = [
      JSON.stringify({ content: [] }),
      JSON.stringify({ $cont: { path: ['content'], items } }),
    ];
    const [record] = [...readRecords(lines, () => '')] as { content: number[] }[];
    expect(record!.content.length).toBe(500_000);
    expect(record!.content[499_999]).toBe(9);
  });
});

describe('a leading U+FEFF is text, not a byte-order mark (Codex review #6)', () => {
  it('keeps it at the start of a line', () => {
    const reader = new JsonlLineReader(1024);
    const bytes = encoder.encode('﻿{"a":1}\n');
    // The line itself is not valid JSON with the character in front, which is what proves it was kept.
    const lines = reader.push(bytes);
    expect(lines).toEqual(['﻿{"a":1}']);
  });
});

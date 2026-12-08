// Generates the golden cold backup v2 folders in tests/fixtures/cold-backup-v2/ (M12 group A4).
//
// This is an independent oracle: plain Node, no project imports, its own deliberately simple
// splitting. The tests read its output with the shared helpers (src/shared/cold-backup-v2-*.ts), so
// a mistake in either one shows up as a mismatch. The README text comes from COLD_BACKUP_FORMAT §9.9.
//
// The fixtures are golden. Regenerate them only for a deliberate format change (COLD_BACKUP_FORMAT
// §8 and §9.10), and review the diff of every generated file before committing.
//
//   node scripts/generate-cold-backup-v2-fixtures.mjs --overwrite
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const V1_FIXTURE = path.join(
  ROOT,
  'tests/fixtures/cold-backup-v1/2026-10-20_184909Z__The-Lantern-Road.novelstudio.json',
);
const OUT = path.join(ROOT, 'tests/fixtures/cold-backup-v2');
const FOLDER = '2026-10-20_184909Z__The-Lantern-Road.novelstudio';

if (!process.argv.includes('--overwrite')) {
  console.error('These are golden fixtures. Pass --overwrite to regenerate them on purpose.');
  process.exit(1);
}

const sha = (buf) => crypto.createHash('sha256').update(buf).digest('hex');
const pad = (n, w) => String(n).padStart(w, '0');
const bytesOf = (s) => Buffer.byteLength(s, 'utf8');
const pretty = (o) => Buffer.from(JSON.stringify(o, null, 2) + '\n', 'utf8');
const EXT = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/gif': 'gif' };

/** The README text, exactly as COLD_BACKUP_FORMAT §9.9 gives it. */
function readmeFromSpec() {
  const spec = fs.readFileSync(path.join(ROOT, 'docs/COLD_BACKUP_FORMAT.md'), 'utf8');
  const section = spec.slice(spec.indexOf('### 9.9'));
  const match = /```\n([\s\S]*?)\n```/.exec(section);
  if (!match) throw new Error('README block not found in COLD_BACKUP_FORMAT §9.9');
  return match[1];
}

/** A real, incompressible PNG, so a split image is still an image. */
function noisePng(size) {
  let seed = 7;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) >> 8) & 0xff;
  const raw = Buffer.alloc(size * (size * 3 + 1));
  for (let y = 0; y < size; y++) {
    raw[y * (size * 3 + 1)] = 0;
    for (let x = 0; x < size * 3; x++) raw[y * (size * 3 + 1) + 1 + x] = rnd();
  }
  const chunk = (type, data) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(zlib.crc32(body) >>> 0);
    return Buffer.concat([len, body, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw, { level: 0 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

/** `blocks` only for a document of exactly the editor shape; anything else is kept whole. */
function contentForm(content) {
  const keys = Object.keys(content);
  return keys.length === 2 && content.type === 'doc' && Array.isArray(content.content)
    ? 'blocks'
    : 'whole';
}

function build(doc, outDir, limits, readme, hand = {}) {
  fs.rmSync(outDir, { recursive: true, force: true });
  const physical = new Set();
  const info = (r) => ({ bytes: r.bytes, parts: r.parts });
  const write = (rel, buf) => {
    const max = limits.maxFileBytes;
    const parts = Math.max(1, Math.ceil(buf.length / max));
    const put = (r, b) => {
      const full = path.join(outDir, r);
      fs.mkdirSync(path.dirname(full), { recursive: true });
      fs.writeFileSync(full, b);
      physical.add(r);
    };
    if (parts === 1) put(rel, buf);
    else {
      for (let i = 0; i < parts; i++) {
        put(`${rel}.part-${pad(i + 1, 4)}`, buf.subarray(i * max, (i + 1) * max));
      }
    }
    return { bytes: buf.length, parts };
  };
  const jsonl = (rel, records, handLines) => {
    const lines = handLines ?? records.map((r) => JSON.stringify(r));
    for (const l of lines) {
      if (bytesOf(l) + 1 > limits.maxRecordBytes) throw new Error(`${rel}: record too long`);
    }
    return write(rel, Buffer.from(lines.map((l) => l + '\n').join(''), 'utf8'));
  };

  let blobCount = 0;
  const allocBlob = (text) => {
    blobCount += 1;
    const buf = Buffer.from(text, 'utf8');
    const f = write(`blobs/${pad(blobCount, 8)}.txt`, buf);
    return { id: blobCount, bytes: f.bytes, parts: f.parts };
  };

  // Pages of at most maxIndexEntries entries; the last page is written first so `next` is known.
  const writeIndex = (collection, entries) => {
    const size = limits.maxIndexEntries;
    const chunks = [];
    for (let i = 0; i < entries.length; i += size) chunks.push(entries.slice(i, i + size));
    if (chunks.length === 0) chunks.push([]);
    let next = null;
    for (let p = chunks.length; p >= 1; p--) {
      const rel = p === 1 ? `${collection}/index.json` : `${collection}/index-${pad(p, 4)}.json`;
      next = info(write(rel, pretty({ page: p, entries: chunks[p - 1], next })));
    }
    return next;
  };

  const dirName = (i, count, id) =>
    `${pad(i + 1, Math.max(4, String(count).length))}__${id.slice(0, 8).toLowerCase()}`;

  const flat = (list, depth = 0, out = []) => {
    for (const s of list) {
      out.push({ s, depth });
      flat(s.children, depth + 1, out);
    }
    return out;
  };

  const writeSections = (collection, roots, extra) => {
    const rows = flat(roots);
    const entries = rows.map(({ s, depth }, i) => ({
      id: s.id,
      depth,
      kind: s.kind,
      displayTitle: s.displayTitle,
      dir: dirName(i, rows.length, s.id),
    }));
    rows.forEach(({ s, depth }, i) => {
      const base = `${collection}/${entries[i].dir}`;
      const text = write(`${base}/text.txt`, Buffer.from(s.plainText + '\n', 'utf8'));
      let content = null;
      let form = null;
      if (s.content !== null) {
        form = contentForm(s.content);
        const records = form === 'blocks' ? s.content.content : [s.content];
        content = info(
          jsonl(`${base}/content.jsonl`, records, hand.contentLines?.(s, records, allocBlob)),
        );
      }
      const file = {
        id: s.id,
        kind: s.kind,
        title: s.title,
        displayTitle: s.displayTitle,
        numbered: s.numbered,
        status: s.status,
        synopsis: s.synopsis,
        wordCount: s.wordCount,
        headerAssetId: s.headerAssetId,
        rev: s.rev,
        createdAt: s.createdAt,
        updatedAt: s.updatedAt,
        text: info(text),
        content,
        contentForm: form,
      };
      if (depth === 0 && extra) Object.assign(file, extra(s));
      write(`${base}/section.json`, pretty(file));
    });
    return writeIndex(collection, entries);
  };

  const book = info(write('book.json', pretty(doc.book)));
  const manuscript = writeSections('manuscript', doc.manuscript);
  const trash = writeSections('trash', doc.trash, (s) => ({
    deletedAt: s.deletedAt,
    originalParentId: s.originalParentId,
  }));

  const mapEntries = doc.maps.map((m, i) => ({
    id: m.id,
    title: m.title,
    template: m.template,
    dir: dirName(i, doc.maps.length, m.id),
  }));
  doc.maps.forEach((m, i) => {
    const base = `maps/${mapEntries[i].dir}`;
    const { nodes, edges, ...view } = m.data;
    const n = jsonl(`${base}/nodes.jsonl`, nodes);
    const e = jsonl(`${base}/edges.jsonl`, edges);
    const raw =
      m.rawData === undefined
        ? null
        : info(write(`${base}/raw.txt`, Buffer.from(m.rawData, 'utf8')));
    write(
      `${base}/map.json`,
      pretty({
        id: m.id,
        title: m.title,
        template: m.template,
        createdAt: m.createdAt,
        updatedAt: m.updatedAt,
        view,
        nodes: info(n),
        edges: info(e),
        raw,
      }),
    );
  });
  const maps = writeIndex('maps', mapEntries);

  const imageEntries = doc.assets.map((a) => {
    const buf = Buffer.from(a.dataBase64, 'base64');
    if (sha(buf) !== a.sha256 || buf.length !== a.bytes) throw new Error(`asset mismatch ${a.id}`);
    const f = write(`images/${a.id.toLowerCase()}.${EXT[a.mime]}`, buf);
    return {
      id: a.id,
      fileName: a.fileName,
      mime: a.mime,
      bytes: a.bytes,
      sha256: a.sha256,
      file: info(f),
    };
  });
  const images = writeIndex('images', imageEntries);

  const files = {
    book,
    manuscript,
    trash,
    maps,
    images,
    codexCategories: info(jsonl('codex/categories.jsonl', doc.codex.categories)),
    codexEntries: info(
      jsonl(
        'codex/entries.jsonl',
        doc.codex.entries,
        hand.entryLines?.(doc.codex.entries, allocBlob),
      ),
    ),
    foreshadows: info(
      jsonl('foreshadows.jsonl', doc.foreshadows, hand.foreshadowLines?.(doc.foreshadows)),
    ),
    snapshots: doc.snapshots === null ? null : info(jsonl('snapshots.jsonl', doc.snapshots)),
    warnings: doc.warnings.length === 0 ? null : info(jsonl('warnings.jsonl', doc.warnings)),
    inventoryPages: 1,
  };
  write('README.txt', Buffer.from(readme + '\n', 'utf8'));

  const manifest = {
    format: 'novelstudio.cold-backup',
    formatVersion: 2,
    exportedAt: doc.exportedAt,
    app: doc.app,
    limits,
    snapshotsIncluded: doc.snapshots !== null,
    stats: doc.stats,
    files,
  };

  // The manifest is listed in the inventory, and the inventory's page count is in the manifest:
  // write the manifest, page the inventory, and repeat if the page count changed.
  for (;;) {
    const manifestBuf = pretty(manifest);
    if (manifestBuf.length > limits.maxFileBytes) throw new Error('manifest larger than one file');
    write('manifest.json', manifestBuf);
    const lines = [...physical]
      .sort()
      .map((rel) => `${sha(fs.readFileSync(path.join(outDir, rel)))}  ${rel}`);
    const pages = [[]];
    let used = 0;
    for (const l of lines) {
      const size = bytesOf(l) + 1;
      if (used + size > limits.maxFileBytes) {
        pages.push([]);
        used = 0;
      }
      pages[pages.length - 1].push(l);
      used += size;
    }
    if (pages.length !== files.inventoryPages) {
      files.inventoryPages = pages.length;
      continue;
    }
    pages.forEach((page, i) => {
      const rel = i === 0 ? 'SHA256SUMS' : `SHA256SUMS-${pad(i + 1, 4)}`;
      fs.writeFileSync(path.join(outDir, rel), Buffer.from(page.join('\n') + '\n', 'utf8'));
    });
    return { files: physical.size, inventoryPages: pages.length };
  }
}

const v1 = JSON.parse(fs.readFileSync(V1_FIXTURE, 'utf8'));
const README = readmeFromSpec();

// ordinary: default limits, nothing split; the exact v1 fixture.
{
  const limits = { maxFileBytes: 67108864, maxRecordBytes: 8388608, maxIndexEntries: 5000 };
  console.log('ordinary', build(v1, path.join(OUT, 'ordinary', FOLDER), limits, README));
}

// split: tiny limits so every oversize rule is used.
{
  const limits = { maxFileBytes: 4096, maxRecordBytes: 1024, maxIndexEntries: 2 };
  const doc = structuredClone(v1);
  const flatAll = (list, out = []) => {
    for (const s of list) {
      out.push(s);
      flatAll(s.children, out);
    }
    return out;
  };
  const sections = flatAll(doc.manuscript);
  const reunion = sections.find((s) => s.title === 'Reunion');

  // (1) Long Chinese text: text.txt crosses a part boundary inside a 3-byte character; content.jsonl
  //     crosses parts; three paragraphs are too long for a record and use side files; one list
  //     block continues in $cont records.
  const longText = '雨停了，她没有抬头。'.repeat(60);
  const shorts = Array.from({ length: 80 }, (_, i) => `Line ${i + 1} of the rain.`);
  const list = {
    type: 'bulletList',
    content: Array.from({ length: 14 }, (_, i) => ({
      type: 'listItem',
      content: [
        {
          type: 'paragraph',
          content: [{ type: 'text', text: `Lantern ${i + 1}: a line of the list.` }],
        },
      ],
    })),
  };
  const para = (t) => ({ type: 'paragraph', content: [{ type: 'text', text: t }] });
  const cutsCharacter = (t) => {
    try {
      new TextDecoder('utf-8', { fatal: true }).decode(
        Buffer.from(t, 'utf8').subarray(0, limits.maxFileBytes),
      );
      return false;
    } catch {
      return true;
    }
  };
  const joined = (h) => [h, longText, longText, longText, ...shorts].join('\n\n');
  let head = reunion.plainText.split('\n\n')[0];
  for (let i = 0; i < 4 && !cutsCharacter(joined(head)); i++) head += 'a';
  if (!cutsCharacter(joined(head))) throw new Error('no character across the part boundary');
  const texts = [head, longText, longText, longText, ...shorts];
  reunion.content = { type: 'doc', content: [...texts.map(para), list] };
  reunion.plainText = [...texts, ...list.content.map((li) => li.content[0].content[0].text)].join(
    '\n\n',
  );
  reunion.wordCount = Array.from(reunion.plainText.replace(/\s/g, '')).length;

  // (2) Stored formatted text that is not of the editor's shape: kept whole (contentForm "whole").
  const prologue = sections.find((s) => s.title === 'Prologue');
  prologue.content = { ...prologue.content, attrs: { legacy: true } };

  // (3) A big image: four parts.
  const png = noisePng(64);
  const illustration = doc.assets.find((a) => a.fileName === 'illustration.png');
  illustration.dataBase64 = png.toString('base64');
  illustration.bytes = png.length;
  illustration.sha256 = sha(png);

  // (4) One very long codex value: a side file that is itself split.
  const lin = doc.codex.entries.find((e) => e.title === 'Lin Yao');
  const background = lin.fields.find((f) => f.key === 'background');
  background.value = '她在海边长大，潮声是她最早的语言。'.repeat(300);

  // (5) A thread with many occurrences: continues in $cont records.
  const compass = doc.foreshadows.find((f) => f.title === 'The broken compass');
  const firstOccurrence = compass.occurrences[0];
  for (let i = 0; i < 9; i++) {
    compass.occurrences.push({
      ...firstOccurrence,
      id: `00000000-0000-4000-8000-0000000000${pad(i + 10, 2)}`,
      role: 'hint',
      excerpt: `Another look ${i + 1}.`,
      note: '',
    });
  }

  doc.stats.occurrences = doc.foreshadows.reduce((n, f) => n + f.occurrences.length, 0);
  doc.stats.words = sections.reduce((n, s) => n + s.wordCount, 0);

  // Hand-made splitting, deliberately different from the library's algorithm.
  const hand = {
    contentLines(s, records, allocBlob) {
      if (s !== reunion) return undefined;
      const lines = records.slice(0, -1).map((b) => {
        if (bytesOf(JSON.stringify(b)) + 1 <= limits.maxRecordBytes) return JSON.stringify(b);
        return JSON.stringify(para({ $blob: allocBlob(b.content[0].text) }));
      });
      const items = list.content;
      const cont = (a, b) =>
        JSON.stringify({ $cont: { path: ['content'], items: items.slice(a, b) } });
      return [
        ...lines,
        JSON.stringify({ ...list, content: items.slice(0, 4) }),
        cont(4, 9),
        cont(9, 14),
      ];
    },
    entryLines(entries, allocBlob) {
      return entries.map((e) => {
        if (e !== lin) return JSON.stringify(e);
        const copy = structuredClone(e);
        copy.fields.find((f) => f.key === 'background').value = {
          $blob: allocBlob(background.value),
        };
        return JSON.stringify(copy);
      });
    },
    foreshadowLines(threads) {
      return threads.flatMap((t) => {
        if (t !== compass) return [JSON.stringify(t)];
        const occ = t.occurrences;
        const lines = [JSON.stringify({ ...t, occurrences: occ.slice(0, 2) })];
        for (let i = 2; i < occ.length; i += 3) {
          lines.push(
            JSON.stringify({ $cont: { path: ['occurrences'], items: occ.slice(i, i + 3) } }),
          );
        }
        return lines;
      });
    },
  };
  console.log('split', build(doc, path.join(OUT, 'split', FOLDER), limits, README, hand));
  fs.writeFileSync(path.join(OUT, 'split', 'source.json'), JSON.stringify(doc, null, 2) + '\n');
}

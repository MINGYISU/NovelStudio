import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { GuardReply, ServerMessage } from '../shared/schemas/automation.ts';
import type { ContentDoc } from '../shared/schemas/content.ts';
import { exportBookV2 } from './services/cold-backup-v2-export.ts';
import { restoreColdBackupFolder } from './services/cold-backup-v2-restore.ts';
import { Harness, paragraphs } from './test-support.ts';

const onWrite = vi.fn();
let h: Harness;

beforeEach(async () => {
  h = await new Harness({ onWrite }).start();
  onWrite.mockClear();
});
afterEach(() => h.cleanup());

const NOTE_ID = crypto.randomUUID();
const SECRET = 'PRIVATE-NOTE-SENTINEL';

/** A part with a chapter holding formatted text and a private note, a second chapter and an entry. */
async function seed() {
  const bookId = (await h.createBook('Automated')).id;
  const partId = (await h.createNode(bookId, 'part', null, 'Part')).id;
  const chapterId = (await h.createNode(bookId, 'chapter', partId, 'Door')).id;
  const otherId = (await h.createNode(bookId, 'chapter', partId, 'Other')).id;
  const content: ContentDoc = {
    type: 'doc',
    content: [
      {
        type: 'paragraph',
        content: [
          { type: 'text', text: 'She opened the ' },
          { type: 'text', text: 'old', marks: [{ type: 'italic' }] },
          { type: 'text', text: ' door and ' },
          {
            type: 'text',
            text: 'stepped outside',
            marks: [{ type: 'authorNoteAnchor', attrs: { noteId: NOTE_ID } }],
          },
          { type: 'text', text: '.' },
        ],
      },
    ],
  };
  const noted = await h.api('POST', `/api/nodes/${chapterId}/notes`, {
    noteId: NOTE_ID,
    body: SECRET,
    content,
    rev: 0,
  });
  expect(noted.statusCode, noted.body).toBe(201);
  await h.api('POST', `/api/books/${bookId}/codex/seed`);
  const codex = await get<{ categories: { id: string }[] }>(`/api/cli/books/${bookId}/codex`);
  const categoryId = codex.categories[0]!.id;
  const entry = await apply<{ entryId: string }>(`/api/cli/books/${bookId}/codex/entries`, {
    categoryId,
    title: 'Mira',
    summary: 'A gardener.',
  });
  onWrite.mockClear();
  return { bookId, partId, chapterId, otherId, categoryId, entryId: entry.entryId };
}

async function get<T>(url: string): Promise<T> {
  const res = await h.api('GET', url);
  expect(res.statusCode, res.body).toBe(200);
  return res.json<T>();
}

async function apply<T>(url: string, body: object): Promise<T> {
  const res = await h.api('POST', url, { ...body, apply: true });
  expect(res.statusCode, res.body).toBe(200);
  return res.json<T>();
}

async function refused(url: string, body: object, code: string) {
  const before = everything();
  const res = await h.api('POST', url, { apply: true, ...body });
  expect(res.json<{ error?: { code: string } }>().error?.code, res.body).toBe(code);
  expect(everything()).toEqual(before);
}

/** Every stored row and every file that is not the database itself. */
function everything() {
  const db = h.store.db;
  const tables = db
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'")
    .all() as { name: string }[];
  return {
    rows: Object.fromEntries(
      tables.map(({ name }) => [name, db.prepare(`SELECT * FROM "${name}"`).all()]),
    ),
    files: fs
      .readdirSync(h.tmp, { recursive: true, encoding: 'utf8' })
      .filter((f) => !f.includes('.db'))
      .sort(),
  };
}

const rev = async (id: string) => (await get<{ rev: number }>(`/api/cli/sections/${id}`)).rev;
const tree = (bookId: string) =>
  get<{ treeToken: string; sections: { id: string; title: string }[] }>(
    `/api/cli/books/${bookId}/tree`,
  );

/** The edit that rewords `from`, built from what search reports. */
async function rewording(bookId: string, from: string, to: string) {
  const res = await h.api('POST', `/api/cli/books/${bookId}/search`, { query: from });
  const [match] = res.json<{
    matches: { sectionId: string; rev: number; start: number; end: number }[];
  }>().matches;
  const { sectionId, ...range } = match!;
  return {
    url: `/api/cli/sections/${sectionId}/edit`,
    body: { rev: range.rev, start: range.start, end: range.end, expect: from, replacement: to },
  };
}

describe('reading from the command line (CLI-02)', () => {
  it('never returns a private note or its id (NOTE-04)', async () => {
    const { bookId, chapterId } = await seed();
    const replies = await Promise.all(
      [
        '/api/cli/books',
        `/api/cli/books/${bookId}/tree`,
        `/api/cli/sections/${chapterId}`,
        `/api/cli/books/${bookId}/codex`,
        `/api/cli/books/${bookId}/maps`,
        `/api/cli/books/${bookId}/foreshadows`,
        `/api/books/${bookId}/export?format=md`,
        `/api/books/${bookId}/export?format=txt`,
      ].map((url) => h.api('GET', url)),
    );
    replies.push(await h.api('POST', `/api/cli/books/${bookId}/search`, { query: 'outside' }));
    const { url, body } = await rewording(bookId, 'stepped outside', 'ran out');
    replies.push(await h.api('POST', url, { ...body, apply: false }));
    replies.push(await h.api('POST', url, { ...body, apply: true }));
    replies.push(await h.api('POST', `/api/cli/books/${bookId}/search`, { query: SECRET }));

    for (const reply of replies) {
      expect(reply.statusCode, reply.body).toBe(200);
      expect(reply.body).not.toContain(NOTE_ID);
      expect(reply.body.replace(`"query":"${SECRET}"`, '')).not.toContain(SECRET);
    }
    expect(replies.at(-1)!.json<{ matches: unknown[] }>().matches).toEqual([]);
  });

  it('does not count a search as something to back up', async () => {
    const { bookId } = await seed();
    await h.api('POST', `/api/cli/books/${bookId}/search`, { query: 'door' });
    expect(onWrite).not.toHaveBeenCalled();
  });
});

describe('previewing a write (CLI-04)', () => {
  it('leaves rows, snapshots and files as they were, for every command', async () => {
    const ids = await seed();
    const { url, body } = await rewording(ids.bookId, 'door', 'gate');
    await h.api('PUT', '/api/settings/cold-backup', { dir: path.join(h.tmp, 'cold') });
    onWrite.mockClear();
    const before = everything();
    const previews: [string, object][] = [
      ['/api/cli/books', { title: 'New' }],
      [`/api/cli/books/${ids.bookId}/sections`, { kind: 'chapter', parentId: ids.partId }],
      [`/api/cli/sections/${ids.chapterId}/rename`, { title: 'Gate' }],
      [`/api/cli/sections/${ids.otherId}/move`, { parentId: ids.partId, index: 0 }],
      [`/api/cli/sections/${ids.partId}/trash`, {}],
      [url, body],
      [`/api/cli/books/${ids.bookId}/codex/entries`, { categoryId: ids.categoryId, title: 'Oren' }],
      [`/api/cli/codex/${ids.entryId}/edit`, { summary: 'A thief.' }],
      [`/api/cli/books/${ids.bookId}/backup`, {}],
    ];
    for (const [target, payload] of previews) {
      const res = await h.api('POST', target, { ...payload, apply: false });
      expect(res.json(), res.body).toMatchObject({ applied: false });
    }
    expect(everything()).toEqual(before);
    expect(onWrite).not.toHaveBeenCalled();
  });

  it('reports what applying would need and change', async () => {
    const { bookId, partId, chapterId, otherId } = await seed();
    const trash = await h.api('POST', `/api/cli/sections/${partId}/trash`, { apply: false });
    expect(trash.json()).toMatchObject({
      sections: [partId, chapterId, otherId],
      expect: { tree: (await tree(bookId)).treeToken },
    });
    const { url, body } = await rewording(bookId, 'door', 'gate');
    const edit = await h.api('POST', url, { ...body, apply: false });
    expect(edit.json()).toMatchObject({
      before: 'She opened the old door and stepped outside.',
      after: 'She opened the old gate and stepped outside.',
      rev: 1,
    });
  });
});

describe('applying a write (CLI-03, CLI-04)', () => {
  it('rewords a passage and keeps the old text, formatting and notes in a snapshot', async () => {
    const { bookId, chapterId } = await seed();
    const original = (await get<{ node: { content: ContentDoc } }>(`/api/nodes/${chapterId}`)).node
      .content;
    const { url, body } = await rewording(bookId, 'stepped outside', 'ran out');
    expect(await apply(url, body)).toMatchObject({ applied: true, rev: 2 });
    expect(onWrite).toHaveBeenCalledTimes(1);

    const { snapshots } = await get<{ snapshots: { id: string; reason: string }[] }>(
      `/api/nodes/${chapterId}/snapshots`,
    );
    const kept = snapshots.find((s) => s.reason === 'before-replace')!;
    const notes = await get<{ notes: { id: string; anchorState: string; excerpt: string }[] }>(
      `/api/nodes/${chapterId}/notes`,
    );
    expect(notes.notes).toMatchObject([
      // The excerpt stays what it was when the note was written; the mark stays on the passage.
      { id: NOTE_ID, anchorState: 'present', excerpt: 'stepped outside' },
    ]);

    const restored = await h.api('POST', `/api/snapshots/${kept.id}/restore`, { rev: 2 });
    expect(restored.statusCode, restored.body).toBe(200);
    const now = await get<{ node: { content: ContentDoc } }>(`/api/nodes/${chapterId}`);
    expect(now.node.content).toEqual(original);

    const cold = path.join(h.tmp, 'cold');
    const ctx = { db: h.store.db, paths: h.store.paths, homedir: h.home };
    const { folder } = await exportBookV2(ctx, bookId, cold, false, { includeSnapshots: true });
    const target = await new Harness().start();
    try {
      const result = await restoreColdBackupFolder(target.store.db, target.store.paths, folder);
      expect(result).toMatchObject({ warnings: [] });
      for (const sql of [
        'SELECT id, content, plain_text FROM nodes ORDER BY id',
        'SELECT id, reason, content FROM snapshots ORDER BY id',
        'SELECT id, body, excerpt, anchor_state FROM author_notes ORDER BY id',
      ]) {
        expect(target.store.db.prepare(sql).all(), sql).toEqual(h.store.db.prepare(sql).all());
      }
    } finally {
      await target.cleanup();
    }
  });

  it('creates, renames, moves and trashes sections', async () => {
    const { bookId, partId, chapterId, otherId } = await seed();
    const { sectionId } = await apply<{ sectionId: string }>(`/api/cli/books/${bookId}/sections`, {
      kind: 'chapter',
      parentId: partId,
      title: 'Third',
    });
    await apply(`/api/cli/sections/${sectionId}/rename`, { title: 'Last', expectTitle: 'Third' });
    await apply(`/api/cli/sections/${sectionId}/move`, {
      parentId: partId,
      index: 0,
      expectTree: (await tree(bookId)).treeToken,
    });
    expect((await tree(bookId)).sections.map((s) => s.title)).toEqual([
      'Part',
      'Last',
      'Door',
      'Other',
    ]);
    await apply(`/api/cli/sections/${partId}/trash`, {
      expectTree: (await tree(bookId)).treeToken,
      confirm: partId,
    });
    expect((await tree(bookId)).sections).toEqual([]);
    for (const id of [chapterId, otherId]) {
      expect((await h.api('GET', `/api/cli/sections/${id}`)).statusCode).toBe(404);
    }
  });

  it('changes nothing when a precondition is missing or out of date', async () => {
    const { bookId, partId, chapterId, entryId } = await seed();
    const { treeToken } = await tree(bookId);
    const { url, body } = await rewording(bookId, 'door', 'gate');
    const rename = `/api/cli/sections/${chapterId}/rename`;
    const trash = `/api/cli/sections/${partId}/trash`;

    await refused(rename, { title: 'Gate' }, 'VALIDATION_ERROR');
    await refused(rename, { title: 'Gate', expectTitle: 'Window' }, 'PRECONDITION_FAILED');
    await refused(trash, { expectTree: treeToken }, 'CONFIRM_ID_MISMATCH');
    await refused(trash, { expectTree: treeToken, confirm: chapterId }, 'CONFIRM_ID_MISMATCH');
    await refused(trash, { expectTree: 'old', confirm: partId }, 'PRECONDITION_FAILED');
    await refused(url, { ...body, rev: body.rev - 1 }, 'STALE_REVISION');
    await refused(url, { ...body, expect: 'gate' }, 'PASSAGE_MISMATCH');
    await refused(url, { ...body, replacement: 'a\nb' }, 'PASSAGE_NOT_EDITABLE');
    await refused(
      `/api/cli/codex/${entryId}/edit`,
      { summary: 'x', expectUpdatedAt: '2000-01-01T00:00:00.000Z' },
      'PRECONDITION_FAILED',
    );
    await refused(
      `/api/cli/sections/${partId}/move`,
      { parentId: chapterId, index: 0, expectTree: treeToken },
      'INVALID_MOVE',
    );
    expect(onWrite).not.toHaveBeenCalled();
  });

  it('refuses while a hot restore is waiting for the next start', async () => {
    const { chapterId } = await seed();
    h.store.hotBackup.runOnStart();
    const { backups } = await get<{ backups: { name: string }[] }>('/api/hot-backups');
    expect(backups.length).toBeGreaterThan(0);
    const pending = await h.api('POST', `/api/hot-backups/${backups[0]!.name}/restore`);
    expect(pending.statusCode, pending.body).toBeLessThan(300);
    await refused(
      `/api/cli/sections/${chapterId}/rename`,
      { title: 'Gate', expectTitle: 'Door' },
      'RESTORE_PENDING',
    );
  });

  it('rolls everything back when the write fails half way', async () => {
    const { bookId } = await seed();
    const { url, body } = await rewording(bookId, 'door', 'gate');
    h.store.db.exec(
      "CREATE TRIGGER fail_touch BEFORE UPDATE ON books BEGIN SELECT RAISE(ABORT, 'no'); END",
    );
    await refused(url, body, 'INTERNAL_ERROR');
  });

  it('returns the old values of a codex entry and keeps a window from overwriting the new', async () => {
    const { bookId, entryId } = await seed();
    const entry = async () =>
      (
        await get<{ entries: { id: string; summary: string; updatedAt: string }[] }>(
          `/api/cli/books/${bookId}/codex`,
        )
      ).entries.find((e) => e.id === entryId)!;
    const seen = (await entry()).updatedAt;
    await new Promise((resolve) => setTimeout(resolve, 5));
    const result = await apply(`/api/cli/codex/${entryId}/edit`, {
      summary: 'A thief.',
      expectUpdatedAt: seen,
    });
    expect(result).toMatchObject({
      changes: [{ field: 'summary', from: 'A gardener.', to: 'A thief.' }],
    });

    const stale = await h.api('PATCH', `/api/codex/entries/${entryId}`, {
      summary: 'Typed over it.',
      baseUpdatedAt: seen,
    });
    expect(stale.statusCode, stale.body).toBe(409);
    expect((await entry()).summary).toBe('A thief.');

    const current = await h.api('PATCH', `/api/codex/entries/${entryId}`, {
      summary: 'Seen first.',
      baseUpdatedAt: (await entry()).updatedAt,
    });
    expect(current.statusCode, current.body).toBe(200);
  });
});

describe('a cold backup from the command line (CLI-03)', () => {
  it('writes one to the configured folder, and only when applied', async () => {
    const { bookId } = await seed();
    const dir = path.join(h.tmp, 'cold');
    const url = `/api/cli/books/${bookId}/backup`;
    await refused(url, {}, 'COLD_BACKUP_NOT_CONFIGURED');
    await h.api('PUT', '/api/settings/cold-backup', { dir });
    const preview = await h.api('POST', url, { apply: false });
    expect(preview.json()).toMatchObject({ applied: false, dir });
    expect(fs.existsSync(dir) ? fs.readdirSync(dir) : []).toEqual([]);
    expect(await apply(url, {})).toMatchObject({ applied: true, bookId });
    expect(fs.readdirSync(dir)).toHaveLength(1);
  });
});

describe('open windows during a write (CLI-07)', () => {
  /** A browser connected to this server; it answers over HTTP as a real one does. */
  function browser(answer: GuardReply['answer'], atGuard: () => void = () => {}) {
    const messages: ServerMessage[] = [];
    let connectionId = '';
    h.app.windowHub!.connect({
      send: (message) => {
        messages.push(message);
        if (message.type === 'hello') connectionId = message.connectionId;
        if (message.type !== 'guard') return;
        atGuard();
        void h.api('POST', '/api/server/automation/replies', {
          requestId: message.requestId,
          connectionId,
          answer,
        });
      },
    });
    return messages;
  }

  it('asks first, writes, then tells them what changed and lets go', async () => {
    const { bookId, chapterId } = await seed();
    const messages = browser('ok');
    const { url, body } = await rewording(bookId, 'door', 'gate');
    await apply(url, body);
    expect(messages.map((m) => m.type)).toEqual(['hello', 'guard', 'changed', 'release']);
    expect(messages[1]).toMatchObject({ affected: { bookId, text: [chapterId] } });
    expect(messages[2]).toMatchObject({
      change: { bookId, sections: [chapterId], entries: [] },
    });
  });

  it('writes nothing when a window has unsaved work there', async () => {
    const { bookId } = await seed();
    browser('busy');
    const { url, body } = await rewording(bookId, 'door', 'gate');
    await refused(url, body, 'EDITOR_BUSY');
  });

  it('checks again after the windows have answered', async () => {
    const { bookId, chapterId } = await seed();
    const { url, body } = await rewording(bookId, 'door', 'gate');
    // A save that was already on its way lands while the windows are being asked.
    let saved: Promise<unknown> = Promise.resolve();
    browser('ok', () => {
      saved = h.saveContent(chapterId, paragraphs('Typed meanwhile.'), body.rev);
    });
    const res = await h.api('POST', url, { ...body, apply: true });
    await saved;
    expect(res.json<{ error: { code: string } }>().error.code, res.body).toBe('STALE_REVISION');
    expect(await rev(chapterId)).toBe(body.rev + 1);
  });

  it('does not disturb windows for a request that cannot succeed', async () => {
    const { bookId } = await seed();
    const messages = browser('ok');
    const { url, body } = await rewording(bookId, 'door', 'gate');
    await refused(url, { ...body, expect: 'gate' }, 'PASSAGE_MISMATCH');
    expect(messages.map((m) => m.type)).toEqual(['hello']);
  });
});

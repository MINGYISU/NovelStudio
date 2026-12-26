import { extractNoteIds } from '../../shared/author-notes.ts';
import { extractAnchorIds } from '../../shared/foreshadow-anchors.ts';
import { docToPlainText } from '../../shared/prosemirror-text.ts';
import { projectDoc, replacePassage, type PassageRefusal } from '../../shared/passage.ts';
import type { Affected, Change } from '../../shared/schemas/automation.ts';
import type {
  CliCreateBook,
  CliCreateEntry,
  CliCreateSection,
  CliEdit,
  CliEditEntry,
  CliMove,
  CliRename,
  CliTrash,
} from '../../shared/schemas/cli.ts';
import type { CodexField } from '../../shared/schemas/codex.ts';
import { contentSchema } from '../../shared/schemas/content.ts';
import { isDescendant } from '../../shared/tree.ts';
import type { TreeNode } from '../../shared/types.ts';
import { countWords } from '../../shared/wordcount.ts';
import type { DataPaths } from '../config.ts';
import type { Db } from '../db/connection.ts';
import { ApiError } from '../errors.ts';
import { getEntry } from '../repos/codex.ts';
import { syncAnchors } from '../repos/foreshadows.ts';
import { syncNoteAnchors } from '../repos/notes.ts';
import { getNode, listNodes, touchBook, writeNodeContent } from '../repos/nodes.ts';
import {
  liveNodes,
  parseStoredContent,
  treeToken,
  AutomationReadService,
} from './automation-read.ts';
import type { CodexService } from './codex.ts';
import type { ColdBackupService } from './cold-backup.ts';
import { pendingHotRestore } from './hot-backup-restore.ts';
import type { LibraryService } from './library.ts';
import type { ManuscriptService } from './manuscript.ts';
import type { SnapshotService } from './snapshots.ts';
import type { WindowHub } from './window-hub.ts';

export interface AutomationWriteDeps {
  db: Db;
  paths: DataPaths;
  library: LibraryService;
  manuscript: ManuscriptService;
  codex: CodexService;
  snapshots: SnapshotService;
  coldBackup: ColdBackupService;
  read: AutomationReadService;
  hub: WindowHub;
  isStopping: () => boolean;
}

interface Write<T> {
  /** Validates and writes. Runs inside one transaction, which a preview rolls back. */
  run: (apply: boolean) => T;
  /** What open windows must hold still; omitted when nothing existing changes. */
  affected?: () => Affected;
  change: (result: T) => Change | null;
}

const ROLLBACK = Symbol('preview');

const REFUSALS: Record<Exclude<PassageRefusal, 'range' | 'mismatch'>, string> = {
  span: 'The range must lie within one paragraph and one formatting run.',
  control: 'The replacement cannot contain line breaks or control characters.',
  anchor:
    'This would remove all the text a passage note or foreshadowing anchor is attached to. Delete it in the app.',
};

function refusal(reason: PassageRefusal): ApiError {
  if (reason === 'range') {
    return new ApiError(400, 'VALIDATION_ERROR', 'The range is not inside the text.');
  }
  if (reason === 'mismatch') {
    return new ApiError(
      409,
      'PASSAGE_MISMATCH',
      'The text at that range is not the expected text.',
    );
  }
  return new ApiError(409, 'PASSAGE_NOT_EDITABLE', REFUSALS[reason]);
}

/** A precondition is optional in a preview, which reports the current value, and needed to apply. */
function check(apply: boolean, name: string, given: string | undefined, current: string): void {
  if (given === undefined) {
    if (apply) {
      throw new ApiError(400, 'VALIDATION_ERROR', `${name} is required to apply this change.`);
    }
    return;
  }
  if (given !== current) {
    throw new ApiError(
      409,
      'PRECONDITION_FAILED',
      'This was changed in the meantime. Read it again.',
    );
  }
}

function setValues(fields: readonly CodexField[], values: Record<string, string>): CodexField[] {
  const unknown = Object.keys(values).filter((key) => !fields.some((f) => f.key === key));
  if (unknown.length > 0) {
    throw new ApiError(
      400,
      'VALIDATION_ERROR',
      `Unknown field: ${unknown.join(', ')}. This entry has: ${fields.map((f) => f.key).join(', ')}.`,
    );
  }
  return fields.map((f) => (Object.hasOwn(values, f.key) ? { ...f, value: values[f.key]! } : f));
}

const change = (
  bookId: string | null,
  sections: string[] = [],
  entries: string[] = [],
): Change => ({
  bookId,
  sections,
  entries,
});

/**
 * The writes the command line may make (CLI-03, CLI-04). Each checks its preconditions inside the
 * transaction that writes, asks open windows to confirm they have nothing unsaved, and can be
 * previewed without any lasting effect.
 */
export class AutomationWriteService {
  private queue: Promise<unknown> = Promise.resolve();

  constructor(private readonly deps: AutomationWriteDeps) {}

  createBook({ apply, ...body }: CliCreateBook) {
    return this.write(apply, {
      run: (applied) => {
        const book = this.deps.library.create(body);
        return { ...(applied ? { bookId: book.id } : {}), title: book.title, author: book.author };
      },
      change: () => change(null),
    });
  }

  createSection(bookId: string, { apply, ...body }: CliCreateSection) {
    return this.write(apply, {
      run: (applied) => {
        if (body.parentId) this.requireLive(body.parentId, bookId);
        const { node } = this.deps.manuscript.create(bookId, body);
        return {
          ...(applied ? { sectionId: node.id } : {}),
          bookId,
          kind: node.kind,
          parentId: node.parentId,
          index: node.position,
          title: node.title,
          numbered: node.numbered,
        };
      },
      change: () => change(bookId),
    });
  }

  rename(id: string, { apply, title, expectTitle }: CliRename) {
    return this.write(apply, {
      affected: () => this.affected(id, { titles: [id] }),
      run: (applied) => {
        const node = this.requireLive(id);
        check(applied, 'expectTitle', expectTitle, node.title);
        this.deps.manuscript.update(id, { title });
        return { sectionId: id, bookId: node.bookId, expect: { title: node.title }, title };
      },
      change: (r) => change(r.bookId),
    });
  }

  move(id: string, { apply, parentId, index, expectTree }: CliMove) {
    return this.write(apply, {
      affected: () => this.affected(id, { tree: true }),
      run: (applied) => {
        const node = this.requireLive(id);
        if (parentId) this.requireLive(parentId, node.bookId);
        const before = treeToken(listNodes(this.deps.db, node.bookId));
        check(applied, 'expectTree', expectTree, before);
        const nodes = this.deps.manuscript.move(id, { parentId, index });
        return {
          sectionId: id,
          bookId: node.bookId,
          title: node.title,
          from: { parentId: node.parentId, index: node.position },
          to: { parentId, index },
          expect: { tree: before },
          ...(applied ? { treeToken: treeToken(nodes) } : {}),
        };
      },
      change: (r) => change(r.bookId),
    });
  }

  trash(id: string, { apply, expectTree, confirm }: CliTrash) {
    /** The section and every live section under it. */
    const subtree = () => {
      const node = this.requireLive(id);
      const nodes = listNodes(this.deps.db, node.bookId);
      return liveNodes(nodes)
        .map((n) => n.node.id)
        .filter((other) => other === id || isDescendant(nodes, other, id));
    };
    return this.write(apply, {
      affected: () => {
        const ids = subtree();
        return this.affected(id, { text: ids, titles: ids, tree: true });
      },
      run: (applied) => {
        const node = this.requireLive(id);
        const before = treeToken(listNodes(this.deps.db, node.bookId));
        check(applied, 'expectTree', expectTree, before);
        if (applied && confirm !== id) {
          throw new ApiError(
            400,
            'CONFIRM_ID_MISMATCH',
            'Repeat the exact section ID in confirm to move it to the trash.',
          );
        }
        const ids = subtree();
        const words = listNodes(this.deps.db, node.bookId)
          .filter((n) => ids.includes(n.id))
          .reduce((sum, n) => sum + n.wordCount, 0);
        const nodes = this.deps.manuscript.trash(id);
        return {
          sectionId: id,
          bookId: node.bookId,
          title: node.title,
          sections: ids,
          words,
          expect: { tree: before },
          ...(applied ? { treeToken: treeToken(nodes) } : {}),
        };
      },
      change: (r) => change(r.bookId, r.sections),
    });
  }

  /** Rewords one passage, keeping the old text in a snapshot (ED-10). */
  async edit(id: string, { apply, rev, ...edit }: CliEdit) {
    const result = await this.write(apply, {
      affected: () => this.affected(id, { text: [id] }),
      run: (applied) => this.rewrite(id, rev, edit, applied),
      change: (r) => (r.changed ? change(r.bookId, [id]) : null),
    });
    if (result.applied && result.changed) this.deps.snapshots.markSeen(id);
    return result;
  }

  createEntry(bookId: string, { apply, fields, ...body }: CliCreateEntry) {
    return this.write(apply, {
      run: (applied) => {
        let { entry } = this.deps.codex.createEntry(bookId, body);
        if (fields) {
          entry = this.deps.codex.updateEntry(entry.id, {
            fields: setValues(entry.fields, fields),
          }).entry;
        }
        return {
          ...(applied ? { entryId: entry.id } : {}),
          bookId,
          categoryId: entry.categoryId,
          title: entry.title,
          summary: entry.summary,
          fields: entry.fields,
        };
      },
      change: () => change(bookId),
    });
  }

  async editEntry(id: string, { apply, expectUpdatedAt, ...body }: CliEditEntry) {
    const result = await this.write(apply, {
      affected: () => {
        const entry = this.requireEntry(id);
        return { bookId: entry.bookId, text: [], titles: [], entries: [id], tree: false };
      },
      run: (applied) => {
        const before = this.requireEntry(id);
        check(applied, 'expectUpdatedAt', expectUpdatedAt, before.updatedAt);
        const fields = body.fields ? setValues(before.fields, body.fields) : undefined;
        const { entry } = this.deps.codex.updateEntry(id, {
          ...(body.title !== undefined ? { title: body.title } : {}),
          ...(body.summary !== undefined ? { summary: body.summary } : {}),
          ...(fields ? { fields } : {}),
        });
        // Entries have no history, so the old values are returned: they are the way back.
        const changes: { field: string; from: string; to: string }[] = [];
        const compare = (field: string, from: string, to: string) => {
          if (from !== to) changes.push({ field, from, to });
        };
        compare('title', before.title, entry.title);
        compare('summary', before.summary, entry.summary);
        for (const f of entry.fields) {
          compare(
            `fields.${f.key}`,
            before.fields.find((x) => x.key === f.key)?.value ?? '',
            f.value,
          );
        }
        return {
          entryId: id,
          bookId: entry.bookId,
          changes,
          expect: { updatedAt: before.updatedAt },
          ...(applied ? { updatedAt: entry.updatedAt } : {}),
        };
      },
      change: (r) => change(r.bookId, [], [id]),
    });
    if (result.applied && result.updatedAt) {
      this.deps.codex.noteExternalEdit(id, result.updatedAt);
    }
    return result;
  }

  /** Runs the configured cold backup (COLD-02); it holds the private notes, like any other. */
  async backup(bookId: string, apply: boolean) {
    this.refuseIfClosing();
    this.deps.library.requireBook(bookId);
    if (!apply) {
      return { applied: false as const, bookId, ...this.deps.coldBackup.previewExport() };
    }
    const result = await this.deps.coldBackup.exportBook(bookId);
    return { applied: true as const, ...result };
  }

  private rewrite(
    id: string,
    rev: number,
    edit: { start: number; end: number; expect: string; replacement: string },
    applied: boolean,
  ) {
    const { db, library, snapshots, read } = this.deps;
    const { node, row } = read.requireLiveSection(id);
    library.requireLiveBook(node.bookId);
    if (row.rev !== rev) {
      throw new ApiError(
        409,
        'STALE_REVISION',
        'This section was changed elsewhere. Read it again.',
      );
    }
    const doc = parseStoredContent(row);
    if (!doc) {
      throw new ApiError(500, 'CONTENT_INVALID', 'The stored text of this section is unreadable.');
    }
    const replaced = replacePassage(doc, edit);
    if (!replaced.ok) throw refusal(replaced.reason);
    const checked = contentSchema.safeParse(replaced.doc);
    if (!checked.success) {
      throw new ApiError(
        400,
        'INVALID_REPLACEMENT',
        'The replacement would produce text the editor cannot store. Nothing was changed.',
      );
    }

    const projection = projectDoc(doc);
    const block = projection.blocks.find((b) => edit.start >= b.start && edit.end <= b.end)!;
    const before = projection.text.slice(block.start, block.end);
    const after =
      before.slice(0, edit.start - block.start) +
      edit.replacement +
      before.slice(edit.end - block.start);
    const changed = edit.replacement !== edit.expect;
    const summary = { sectionId: id, bookId: node.bookId, changed, before, after, expect: { rev } };
    if (!changed) return { ...summary, rev };

    const now = new Date();
    const plainText = docToPlainText(checked.data);
    snapshots.takeBeforeReplace(row, now);
    const written = writeNodeContent(
      db,
      id,
      rev,
      { content: JSON.stringify(checked.data), plainText, wordCount: countWords(plainText) },
      now.toISOString(),
    );
    if (!written) throw new ApiError(409, 'STALE_REVISION', 'The section changed. Read it again.');
    syncAnchors(db, node.bookId, id, extractAnchorIds(checked.data));
    syncNoteAnchors(db, id, extractNoteIds(checked.data));
    touchBook(db, node.bookId, now.toISOString());
    return { ...summary, rev: applied ? rev + 1 : rev };
  }

  private requireLive(id: string, bookId?: string): TreeNode {
    const found = getNode(this.deps.db, id);
    const node = found
      ? liveNodes(listNodes(this.deps.db, found.bookId)).find((n) => n.node.id === id)?.node
      : undefined;
    if (!node || (bookId !== undefined && node.bookId !== bookId)) {
      throw new ApiError(404, 'NOT_FOUND', 'Section not found.');
    }
    this.deps.library.requireLiveBook(node.bookId);
    return node;
  }

  private requireEntry(id: string) {
    const entry = getEntry(this.deps.db, id);
    if (!entry) throw new ApiError(404, 'NOT_FOUND', 'Entry not found.');
    this.deps.library.requireLiveBook(entry.bookId);
    return entry;
  }

  private affected(id: string, parts: Partial<Affected>): Affected {
    return {
      bookId: this.requireLive(id).bookId,
      text: [],
      titles: [],
      entries: [],
      tree: false,
      ...parts,
    };
  }

  /** Refuses new changes while the server is stopping or a hot restore would discard them. */
  private refuseIfClosing(): void {
    if (this.deps.isStopping()) {
      throw new ApiError(503, 'SERVER_STOPPING', 'The server is stopping.');
    }
    if (pendingHotRestore(this.deps.paths)) {
      throw new ApiError(
        409,
        'RESTORE_PENDING',
        'A hot backup restore is waiting for the next start. Restart NovelStudio or cancel it first.',
      );
    }
  }

  /** Runs the change and undoes it, so a preview can say exactly what applying would do. */
  private rehearse<T>(run: () => T): T {
    let result: T | undefined;
    try {
      this.deps.db.transaction(() => {
        result = run();
        throw ROLLBACK;
      })();
    } catch (error) {
      if (error !== ROLLBACK) throw error;
    }
    return result as T;
  }

  private write<T>(apply: boolean, write: Write<T>): Promise<T & { applied: boolean }> {
    const step = async (): Promise<T & { applied: boolean }> => {
      this.refuseIfClosing();
      // A request that cannot succeed never disturbs an open window.
      const preview = this.rehearse(() => write.run(apply));
      if (!apply) return { applied: false, ...preview };

      const release = write.affected ? await this.deps.hub.guard(write.affected()) : null;
      try {
        this.refuseIfClosing();
        const result = this.deps.db.transaction(() => write.run(true))();
        const done = write.change(result);
        if (done) this.deps.hub.changed(done);
        return { applied: true, ...result };
      } finally {
        release?.();
      }
    };
    // One write at a time, so two of them never hold the same windows.
    const next = this.queue.then(step, step);
    this.queue = next.catch(() => {});
    return next;
  }
}

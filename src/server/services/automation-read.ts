import crypto from 'node:crypto';
import { analyzeForeshadows } from '../../shared/foreshadow.ts';
import { normalizeContent } from '../../shared/content-normalize.ts';
import { computeDisplayTitles } from '../../shared/numbering.ts';
import { projectDoc, searchPassages } from '../../shared/passage.ts';
import { contentSchema, type ContentDoc } from '../../shared/schemas/content.ts';
import { buildTree, type TreeBranch } from '../../shared/tree.ts';
import type { TreeNode } from '../../shared/types.ts';
import type { Db } from '../db/connection.ts';
import { ApiError } from '../errors.ts';
import { listBooks } from '../repos/books.ts';
import { listCategories, listEntries } from '../repos/codex.ts';
import { listThreads } from '../repos/foreshadows.ts';
import { listMaps } from '../repos/maps.ts';
import {
  getNode,
  getNodeContentRow,
  listLiveContentRows,
  listNodes,
  type NodeContentRow,
} from '../repos/nodes.ts';
import type { LibraryService } from './library.ts';

/** Matches returned by one search; more than this and the query should be narrower. */
export const SEARCH_LIMIT = 500;

/** Changes whenever sections are added, moved, trashed or restored (the precondition of a move). */
export function treeToken(nodes: readonly TreeNode[]): string {
  const shape = [...nodes]
    .sort((a, b) => a.id.localeCompare(b.id))
    .map((n) => [n.id, n.parentId, n.position, n.kind, n.deletedAt !== null]);
  return crypto.createHash('sha256').update(JSON.stringify(shape)).digest('hex').slice(0, 16);
}

export function parseStoredContent(row: NodeContentRow): ContentDoc | null {
  try {
    const parsed = contentSchema.safeParse(normalizeContent(JSON.parse(row.content)));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

/** Live sections in reading order; a trashed section hides its whole subtree. */
export function liveNodes(nodes: readonly TreeNode[]): { node: TreeNode; depth: number }[] {
  const out: { node: TreeNode; depth: number }[] = [];
  const walk = (branches: TreeBranch<TreeNode>[], depth: number): void => {
    for (const { node, children } of branches) {
      out.push({ node, depth });
      walk(children, depth + 1);
    }
  };
  walk(buildTree([...nodes]), 0);
  return out;
}

/**
 * What the command line may read (CLI-02): saved state only, and only permitted fields. Text comes
 * from the plain-text projection, so passage notes and their ids never leave the app (NOTE-04).
 */
export class AutomationReadService {
  constructor(
    private readonly db: Db,
    private readonly library: LibraryService,
  ) {}

  books() {
    return {
      books: listBooks(this.db, { trashed: false, sort: 'modified' }).map((b) => ({
        id: b.id,
        title: b.title,
        author: b.author,
        wordCount: b.wordCount,
        updatedAt: b.updatedAt,
      })),
    };
  }

  tree(bookId: string) {
    const book = this.library.requireBook(bookId);
    const nodes = listNodes(this.db, bookId);
    const titles = computeDisplayTitles(nodes, book.structure);
    return {
      bookId,
      title: book.title,
      treeToken: treeToken(nodes),
      sections: liveNodes(nodes).map(({ node, depth }) => ({
        id: node.id,
        parentId: node.parentId,
        kind: node.kind,
        depth,
        index: node.position,
        title: node.title,
        displayTitle: titles.get(node.id) ?? node.title,
        numbered: node.numbered,
        status: node.status,
        synopsis: node.synopsis,
        wordCount: node.wordCount,
      })),
    };
  }

  section(id: string) {
    const { node, row, displayTitle } = this.requireLiveSection(id);
    const doc = parseStoredContent(row);
    if (!doc) {
      throw new ApiError(500, 'CONTENT_INVALID', 'The stored text of this section is unreadable.');
    }
    return {
      id: node.id,
      bookId: node.bookId,
      kind: node.kind,
      title: node.title,
      displayTitle,
      rev: row.rev,
      status: node.status,
      synopsis: node.synopsis,
      wordCount: row.wordCount,
      text: projectDoc(doc).text,
    };
  }

  search(bookId: string, query: string, caseSensitive: boolean) {
    const book = this.library.requireBook(bookId);
    const nodes = listNodes(this.db, bookId);
    const titles = computeDisplayTitles(nodes, book.structure);
    const rows = new Map(listLiveContentRows(this.db, bookId).map((r) => [r.id, r]));
    const matches = [];
    let skipped = 0;
    let truncated = false;
    for (const { node } of liveNodes(nodes)) {
      const row = rows.get(node.id);
      if (!row) continue;
      const doc = parseStoredContent(row);
      if (!doc) {
        skipped += 1;
        continue;
      }
      for (const match of searchPassages(doc, query, caseSensitive)) {
        if (matches.length === SEARCH_LIMIT) {
          truncated = true;
          break;
        }
        matches.push({
          sectionId: node.id,
          displayTitle: titles.get(node.id) ?? node.title,
          rev: row.rev,
          ...match,
        });
      }
      if (truncated) break;
    }
    return { bookId, query, matches, truncated, skipped };
  }

  codex(bookId: string) {
    this.library.requireBook(bookId);
    return {
      bookId,
      categories: listCategories(this.db, bookId).map((c) => ({
        id: c.id,
        name: c.name,
        fields: c.fieldTemplate,
      })),
      entries: listEntries(this.db, bookId).map((e) => ({
        id: e.id,
        categoryId: e.categoryId,
        title: e.title,
        summary: e.summary,
        fields: e.fields,
        updatedAt: e.updatedAt,
      })),
    };
  }

  maps(bookId: string) {
    this.library.requireBook(bookId);
    return {
      bookId,
      maps: listMaps(this.db, bookId).map((m) => ({
        id: m.id,
        title: m.title,
        template: m.template,
        damaged: m.damaged,
        nodes: m.data.nodes.map((n) => ({
          id: n.id,
          title: n.data.title,
          description: n.data.description,
          storyTime: n.data.storyTime,
          links: n.data.links,
        })),
        edges: m.data.edges,
      })),
    };
  }

  /** "Unresolved" is a thread still planned or planted. */
  foreshadows(bookId: string, unresolvedOnly: boolean) {
    const book = this.library.requireBook(bookId);
    const nodes = listNodes(this.db, bookId);
    const titles = computeDisplayTitles(nodes, book.structure);
    const threads = listThreads(this.db, bookId);
    const warnings = analyzeForeshadows(nodes, threads, {
      dormantAfter: book.foreshadow.dormantAfter,
    });
    return {
      bookId,
      threads: threads
        .filter((t) => !unresolvedOnly || t.status === 'planned' || t.status === 'planted')
        .map((t) => ({
          id: t.id,
          title: t.title,
          description: t.description,
          status: t.status,
          notes: t.notes,
          occurrences: t.occurrences.map((o) => ({
            id: o.id,
            sectionId: o.nodeId,
            displayTitle: o.nodeId ? (titles.get(o.nodeId) ?? null) : null,
            role: o.role,
            excerpt: o.excerpt,
            note: o.note,
            anchorState: o.anchorState,
          })),
          warnings: warnings.filter((w) => w.threadId === t.id).map((w) => w.message),
        })),
    };
  }

  requireLiveSection(id: string): {
    node: TreeNode;
    row: NodeContentRow;
    nodes: TreeNode[];
    displayTitle: string;
  } {
    const found = getNode(this.db, id);
    const row = found ? getNodeContentRow(this.db, id) : null;
    if (found && row) {
      const nodes = listNodes(this.db, found.bookId);
      const node = liveNodes(nodes).find((n) => n.node.id === id)?.node;
      if (node) {
        const book = this.library.requireBook(node.bookId);
        const displayTitle = computeDisplayTitles(nodes, book.structure).get(id) ?? node.title;
        return { node, row, nodes, displayTitle };
      }
    }
    throw new ApiError(404, 'NOT_FOUND', 'Section not found.');
  }
}

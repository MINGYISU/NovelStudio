import { useCallback, useMemo } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router';
import {
  treeKey,
  useCreateNode,
  useDuplicateNode,
  useMoveNode,
  useRestoreNode,
  useTrashNode,
  useUpdateNode,
} from '../../api/nodes.ts';
import { checkMove, keyboardMoveTarget, type KeyboardMove } from '../../../shared/tree.ts';
import type { NodeKind, TreeNode } from '../../../shared/types.ts';
import { apiErrorMessage, t, type MessageKey } from '../../i18n/index.ts';
import { useWorkspaceStore } from '../../stores/workspace.ts';
import { saverRegistry } from '../editor/save-registry.ts';
import { hasUnsavedWork } from '../editor/unsaved-work.ts';
import { childKindOf } from './build-items.ts';
import { recordMoveUndo } from './move-undo.ts';
import { useTitleDrafts } from './title-edit.ts';

function messageOf(error: unknown): string {
  return apiErrorMessage(error);
}

export interface TreeActions {
  move: (nodeId: string, parentId: string | null, index: number) => void;
  moveWithKey: (nodeId: string, move: KeyboardMove) => string | null;
  undoMove: () => void;
  createSibling: (node: TreeNode) => void;
  createChild: (node: TreeNode) => void;
  createAtRoot: (kind: NodeKind) => void;
  duplicate: (node: TreeNode) => void;
  /** Resolves false, with a notice, when the title could not be saved; the typed one is kept. */
  rename: (nodeId: string, title: string) => Promise<boolean>;
  setNumbered: (node: TreeNode, numbered: boolean) => void;
  trash: (node: TreeNode) => void;
  /** Restores a trashed section and opens it; rejects with the server's message. */
  restore: (node: TreeNode) => Promise<void>;
}

/** The section and every section below it, trashed or not. */
function subtreeIds(nodes: readonly TreeNode[], rootId: string): string[] {
  const ids = [rootId];
  for (let i = 0; i < ids.length; i++) {
    for (const n of nodes) if (n.parentId === ids[i]) ids.push(n.id);
  }
  return ids;
}

/**
 * Saves pending text of a section and its subtree before it goes to the trash (ED-12): a save
 * that arrives after the trash would be refused. False when anything could not be saved.
 */
async function flushSubtree(nodes: readonly TreeNode[], rootId: string): Promise<boolean> {
  const savers = subtreeIds(nodes, rootId).flatMap((id) => saverRegistry.get(id) ?? []);
  await Promise.all(savers.map((s) => s.flush()));
  return !hasUnsavedWork(savers, []);
}

/** All sidebar write actions. Failures surface as a notice; moves keep one level of undo. */
export function useTreeActions(bookId: string, nodes: readonly TreeNode[]): TreeActions {
  const navigate = useNavigate();
  const client = useQueryClient();
  const moveMutation = useMoveNode(bookId);
  const createMutation = useCreateNode(bookId);
  const duplicateMutation = useDuplicateNode(bookId);
  const updateMutation = useUpdateNode(bookId);
  const trashMutation = useTrashNode(bookId);
  const restoreMutation = useRestoreNode(bookId);
  const { notify, setLastMove, setPendingEditId } = useWorkspaceStore.getState();

  const fail = useCallback(
    (prefix: MessageKey) => (error: unknown) =>
      notify({ tone: 'error', message: `${t(prefix)} ${messageOf(error)}` }),
    [notify],
  );

  return useMemo<TreeActions>(() => {
    // mutateAsync, not mutate: per-call callbacks of `mutate` are dropped when a newer call starts.
    // Read the cache, not the rendered prop: key repeat can outrun React's re-render after an optimistic move.
    const latest = () => client.getQueryData<TreeNode[]>(treeKey(bookId)) ?? nodes;

    const move: TreeActions['move'] = (nodeId, parentId, index) => {
      const current = latest();
      const node = current.find((n) => n.id === nodeId);
      if (!node) return;
      const siblings = current.filter((n) => n.parentId === node.parentId && n.deletedAt === null);
      const before = siblings
        .sort((a, b) => a.position - b.position)
        .findIndex((n) => n.id === nodeId);
      if (node.parentId === parentId && before === index) return;
      if (!checkMove(current, nodeId, parentId, index).ok) return;
      const undo = recordMoveUndo(
        { get: () => useWorkspaceStore.getState().lastMove, set: setLastMove },
        { bookId, nodeId, parentId: node.parentId, index: before },
      );
      moveMutation.mutateAsync({ id: nodeId, parentId, index }).catch((error: unknown) => {
        undo.failed();
        fail('manuscript.action.moveFailed')(error);
      });
    };

    const open = (node: TreeNode) => {
      setPendingEditId(node.id);
      navigate(`/book/${bookId}/manuscript/${node.id}`, { replace: true });
    };

    return {
      move,
      moveWithKey: (nodeId, key) => {
        const target = keyboardMoveTarget(latest(), nodeId, key);
        if (!target) return null;
        move(nodeId, target.parentId, target.index);
        return target.parentId;
      },
      undoMove: () => {
        const last = useWorkspaceStore.getState().lastMove;
        if (!last || last.bookId !== bookId) return;
        setLastMove(null);
        moveMutation
          .mutateAsync({ id: last.nodeId, parentId: last.parentId, index: last.index })
          .catch(fail('manuscript.action.undoFailed'));
      },
      createSibling: (node) =>
        createMutation
          .mutateAsync({ kind: node.kind, parentId: node.parentId, index: node.position + 1 })
          .then(({ node: created }) => open(created))
          .catch(fail('manuscript.action.createFailed')),
      createChild: (node) => {
        const kind = childKindOf(node.kind);
        if (!kind) return;
        createMutation
          .mutateAsync({ kind, parentId: node.id })
          .then(({ node: created }) => open(created))
          .catch(fail('manuscript.action.createFailed'));
      },
      createAtRoot: (kind) =>
        createMutation
          .mutateAsync({ kind, parentId: null })
          .then(({ node: created }) => open(created))
          .catch(fail('manuscript.action.createFailed')),
      duplicate: (node) =>
        duplicateMutation
          .mutateAsync(node.id)
          .then(({ node: copy }) =>
            navigate(`/book/${bookId}/manuscript/${copy.id}`, { replace: true }),
          )
          .catch(fail('manuscript.action.duplicateFailed')),
      rename: (nodeId, title) => {
        const trimmed = title.trim();
        const current = latest().find((n) => n.id === nodeId);
        if (!current || current.title === trimmed) return Promise.resolve(true);
        return updateMutation.mutateAsync({ id: nodeId, patch: { title: trimmed } }).then(
          () => {
            useTitleDrafts.getState().discard(nodeId);
            return true;
          },
          (error: unknown) => {
            useTitleDrafts.getState().keep(nodeId, current.title, trimmed);
            fail('manuscript.action.renameFailed')(error);
            return false;
          },
        );
      },
      setNumbered: (node, numbered) =>
        updateMutation
          .mutateAsync({ id: node.id, patch: { numbered } })
          .catch(fail('manuscript.action.numberingFailed')),
      trash: (node) =>
        void flushSubtree(latest(), node.id)
          .then((saved) => {
            if (!saved) throw new Error(t('manuscript.action.trashUnsaved'));
            return trashMutation.mutateAsync(node.id).catch((error: unknown) => {
              throw new Error(`${t('manuscript.action.trashFailed')} ${messageOf(error)}`);
            });
          })
          .then(() => {
            setLastMove(null);
            notify({
              tone: 'info',
              message: t('manuscript.action.trashed', {
                title: node.title || t('manuscript.action.untitledSection'),
              }),
              action: {
                label: t('common.restore'),
                run: () => {
                  restoreMutation
                    .mutateAsync(node.id)
                    .catch(fail('manuscript.action.restoreFailed'));
                },
              },
            });
          })
          .catch((error: unknown) => notify({ tone: 'error', message: messageOf(error) })),
      restore: async (node) => {
        await restoreMutation.mutateAsync(node.id);
        navigate(`/book/${bookId}/manuscript/${node.id}`, { replace: true });
      },
    };
  }, [
    bookId,
    nodes,
    client,
    navigate,
    fail,
    notify,
    setLastMove,
    setPendingEditId,
    moveMutation,
    createMutation,
    duplicateMutation,
    updateMutation,
    trashMutation,
    restoreMutation,
  ]);
}

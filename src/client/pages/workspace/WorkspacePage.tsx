import * as DropdownMenu from '@radix-ui/react-dropdown-menu';
import { useQueryClient } from '@tanstack/react-query';
import {
  ArrowLeft,
  Download,
  FileText,
  Maximize2,
  Minimize2,
  MoreHorizontal,
  Replace,
  Settings,
  Settings2,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { Link, NavLink, useNavigate, useParams } from 'react-router';
import { exportUrl, useBook } from '../../api/books.ts';
import { threadsKey } from '../../api/foreshadows.ts';
import { treeKey, useTree } from '../../api/nodes.ts';
import { HealthIndicator } from '../../components/HealthIndicator.tsx';
import { Button } from '../../components/ui.tsx';
import { CodexView } from '../../features/codex/CodexView.tsx';
import { ForeshadowView } from '../../features/foreshadow/ForeshadowView.tsx';
import { useForeshadowAnalysis } from '../../features/foreshadow/useForeshadowAnalysis.ts';
import { MapsView } from '../../features/maps/MapsView.tsx';
import { computeDisplayTitles } from '../../../shared/numbering.ts';
import { EditorPanel } from '../../features/editor/EditorPanel.tsx';
import { saverRegistry } from '../../features/editor/save-registry.ts';
import { SaveStatus } from '../../features/editor/SaveStatus.tsx';
import { DetailsPanel } from '../../features/manuscript/DetailsPanel.tsx';
import { NoticeBar } from '../../features/manuscript/NoticeBar.tsx';
import { Resizer } from '../../features/manuscript/Resizer.tsx';
import { Sidebar } from '../../features/manuscript/Sidebar.tsx';
import { FindReplaceDialog } from '../../features/search/FindReplaceDialog.tsx';
import { totalWords } from '../../features/manuscript/build-items.ts';
import { rememberedSection, saveLastNode } from '../../features/manuscript/last-node.ts';
import { StructureDialog } from '../../features/manuscript/StructureDialog.tsx';
import { useT } from '../../i18n/index.ts';
import { triggerDownload, useExportGuard } from '../../features/settings/export-guard.tsx';
import { ExportDialog } from '../../features/settings/ExportDialog.tsx';
import { warningsByNode } from '../../../shared/foreshadow.ts';
import { DEFAULT_DORMANT_AFTER } from '../../../shared/schemas/foreshadow.ts';
import type { TreeNode } from '../../../shared/types.ts';
import { useWorkspaceStore } from '../../stores/workspace.ts';
import libraryStyles from '../library/library.module.css';
import styles from '../../features/manuscript/manuscript.module.css';

/** Workspace layout: top bar with save status, resizable sidebar, editor, details panel. */
export function WorkspacePage({ view }: { view: 'manuscript' | 'codex' | 'maps' | 'foreshadow' }) {
  const t = useT();
  const { bookId, nodeId, entryId, mapId } = useParams();
  const book = useBook(bookId);
  const tree = useTree(book.data && !book.data.deletedAt ? bookId : undefined);
  const sidebarWidth = useWorkspaceStore((s) => s.sidebarWidth);
  const [editingStructure, setEditingStructure] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [replacing, setReplacing] = useState(false);
  const focusMode = useWorkspaceStore((s) => s.focusMode);
  const setFocusMode = useWorkspaceStore((s) => s.setFocusMode);
  const client = useQueryClient();
  const focused = focusMode && view === 'manuscript';
  const { guard, element: exportGuard } = useExportGuard();

  // WS-03: Cmd/Ctrl+Shift+F toggles focus mode, Escape leaves it; Cmd/Ctrl+Alt+F opens find & replace.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const mod = event.metaKey || event.ctrlKey;
      if (mod && event.shiftKey && !event.altKey && event.code === 'KeyF') {
        event.preventDefault();
        if (view === 'manuscript') setFocusMode(!useWorkspaceStore.getState().focusMode);
      } else if (mod && event.altKey && !event.shiftKey && event.code === 'KeyF') {
        event.preventDefault();
        if (view === 'manuscript') setReplacing(true);
      } else if (
        event.key === 'Escape' &&
        useWorkspaceStore.getState().focusMode &&
        !document.querySelector('[role="dialog"], [role="menu"]') &&
        // Escape inside a text field (the find bar) belongs to that field; the editor itself keeps it.
        !(event.target instanceof HTMLInputElement) &&
        !(event.target instanceof HTMLTextAreaElement) &&
        !(event.target instanceof HTMLSelectElement)
      ) {
        setFocusMode(false);
      }
    };
    // Capture phase: the editor consumes Escape before it would bubble up to the window.
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [view, setFocusMode]);

  // Focus mode never outlives the workspace it was switched on in.
  useEffect(() => () => useWorkspaceStore.getState().setFocusMode(false), []);

  // A finished save carries the section's new word count; keep the sidebar and totals current.
  useEffect(() => {
    if (!bookId) return;
    return saverRegistry.onSaved((id, result) => {
      client.setQueryData<TreeNode[]>(treeKey(bookId), (nodes) =>
        nodes?.map((n) => (n.id === id ? { ...n, wordCount: result.wordCount } : n)),
      );
      // Saving text can move an occurrence or change its anchor state (FS-08).
      void client.invalidateQueries({ queryKey: threadsKey(bookId) });
    });
  }, [bookId, client]);

  const nodes = tree.data;
  const navigate = useNavigate();
  const analysis = useForeshadowAnalysis(
    book.data && !book.data.deletedAt ? bookId : undefined,
    nodes,
    book.data?.foreshadow.dormantAfter ?? DEFAULT_DORMANT_AFTER,
    () => navigate(`/book/${bookId}/foreshadow`),
  );
  const warnings = useMemo(() => warningsByNode(analysis.warnings), [analysis.warnings]);
  const selected = nodes?.find((n) => n.id === nodeId && n.deletedAt === null);
  const lastMap = useWorkspaceStore((s) => (bookId ? s.lastMapByBook[bookId] : undefined));
  useEffect(() => {
    if (bookId && selected) saveLastNode(bookId, selected.id);
  }, [bookId, selected]);
  // WS-02: the Manuscript view without a section reopens the last one (library cards, the tab).
  useEffect(() => {
    if (view !== 'manuscript' || nodeId || !bookId || !nodes) return;
    const remembered = rememberedSection(bookId, nodes);
    if (remembered) navigate(`/book/${bookId}/manuscript/${remembered}`, { replace: true });
  }, [view, nodeId, bookId, nodes, navigate]);
  const displayTitle = useMemo(
    () =>
      nodes && selected && book.data
        ? computeDisplayTitles(nodes, book.data.structure, t('common.untitled')).get(selected.id)
        : undefined,
    [nodes, selected, book.data, t],
  );

  if (book.isPending) return <p className={libraryStyles.empty}>{t('common.loading')}</p>;
  if (book.error || !book.data) {
    return (
      <main className={libraryStyles.page}>
        <Link className={libraryStyles.sort} to="/">
          <ArrowLeft size={16} /> {t('workspace.topbar.library')}
        </Link>
        <HealthIndicator />
        <p className={`${libraryStyles.empty} ${libraryStyles.error}`} role="alert">
          {t('workspace.bookOpenFailed')}
        </p>
      </main>
    );
  }
  if (book.data.deletedAt) {
    return (
      <main className={libraryStyles.page}>
        <Link className={libraryStyles.sort} to="/">
          <ArrowLeft size={16} /> {t('workspace.topbar.library')}
        </Link>
        <HealthIndicator />
        <h1 className={libraryStyles.heading}>{book.data.title}</h1>
        <p className={libraryStyles.empty}>{t('workspace.bookTrashed')}</p>
      </main>
    );
  }

  return (
    <div
      className={styles.workspace}
      data-focus={focused ? 'on' : 'off'}
      data-book={book.data.id}
      data-view={view}
    >
      {focused ? (
        <div className={styles.focusBar}>
          <HealthIndicator compact />
          <SaveStatus />
          <Button onClick={() => setFocusMode(false)} aria-label={t('workspace.focus.exit')}>
            <Minimize2 size={16} /> {t('workspace.focus.exit')}
          </Button>
        </div>
      ) : (
        <header className={styles.topBar}>
          <Link className={libraryStyles.sort} to="/">
            <ArrowLeft size={16} /> {t('workspace.topbar.library')}
          </Link>
          <h1 className={styles.bookTitle}>{book.data.title}</h1>
          <nav className={styles.viewTabs} aria-label={t('workspace.topbar.views')}>
            {(
              [
                ['workspace.topbar.manuscript', 'manuscript', `/book/${book.data.id}/manuscript`],
                [
                  'workspace.topbar.maps',
                  'maps',
                  `/book/${book.data.id}/maps${lastMap ? `/${lastMap}` : ''}`,
                ],
                ['workspace.topbar.foreshadow', 'foreshadow', `/book/${book.data.id}/foreshadow`],
                ['workspace.topbar.codex', 'codex', `/book/${book.data.id}/codex`],
              ] as const
            ).map(([label, target, to]) => (
              <NavLink
                key={target}
                to={to}
                className={() => `${styles.viewTab} ${target === view ? styles.viewTabActive : ''}`}
              >
                {t(label)}
              </NavLink>
            ))}
          </nav>
          <HealthIndicator compact />
          <SaveStatus />
          <Button onClick={() => setEditingStructure(true)}>
            <Settings2 size={16} /> {t('workspace.topbar.structure')}
          </Button>
          <DropdownMenu.Root>
            <DropdownMenu.Trigger
              className={libraryStyles.menuButtonInline}
              aria-label={t('workspace.topbar.bookMenu')}
            >
              <MoreHorizontal size={18} />
            </DropdownMenu.Trigger>
            <DropdownMenu.Portal>
              <DropdownMenu.Content className={libraryStyles.menu} align="end" sideOffset={4}>
                {view === 'manuscript' ? (
                  <>
                    <DropdownMenu.Item
                      className={libraryStyles.menuItem}
                      onSelect={() => setFocusMode(true)}
                    >
                      <Maximize2 size={16} /> {t('workspace.focus.enter')}
                    </DropdownMenu.Item>
                    <DropdownMenu.Item
                      className={libraryStyles.menuItem}
                      onSelect={() => setReplacing(true)}
                    >
                      <Replace size={16} /> {t('workspace.menu.findReplace')}
                    </DropdownMenu.Item>
                  </>
                ) : null}
                <DropdownMenu.Item
                  className={libraryStyles.menuItem}
                  onSelect={() =>
                    guard(false, () => triggerDownload(exportUrl(book.data.id, 'md')))
                  }
                >
                  <FileText size={16} /> {t('workspace.menu.exportMarkdown')}
                </DropdownMenu.Item>
                <DropdownMenu.Item
                  className={libraryStyles.menuItem}
                  onSelect={() =>
                    guard(false, () => triggerDownload(exportUrl(book.data.id, 'txt')))
                  }
                >
                  <FileText size={16} /> {t('workspace.menu.exportText')}
                </DropdownMenu.Item>
                <DropdownMenu.Item
                  className={libraryStyles.menuItem}
                  onSelect={() => setExporting(true)}
                >
                  <Download size={16} /> {t('workspace.menu.exportColdBackup')}
                </DropdownMenu.Item>
                <DropdownMenu.Item className={libraryStyles.menuItem} asChild>
                  <Link to="/settings">
                    <Settings size={16} /> {t('workspace.menu.settings')}
                  </Link>
                </DropdownMenu.Item>
              </DropdownMenu.Content>
            </DropdownMenu.Portal>
          </DropdownMenu.Root>
        </header>
      )}
      {view === 'codex' ? (
        <CodexView key={book.data.id} bookId={book.data.id} entryId={entryId} />
      ) : view === 'foreshadow' ? (
        <ForeshadowView
          key={book.data.id}
          bookId={book.data.id}
          nodes={nodes}
          structure={book.data.structure}
          dormantAfter={book.data.foreshadow.dormantAfter}
          threads={analysis.threads}
          warnings={analysis.warnings}
          failed={analysis.failed}
        />
      ) : view === 'maps' ? (
        <MapsView
          key={book.data.id}
          bookId={book.data.id}
          mapId={mapId}
          nodes={nodes}
          treeFailed={tree.isError}
          structure={book.data.structure}
        />
      ) : (
        <div
          className={styles.body}
          style={{
            gridTemplateColumns: focused ? '1fr' : `${sidebarWidth}px 6px minmax(0, 1fr) 17.5rem`,
          }}
        >
          {focused ? null : nodes ? (
            <Sidebar
              key={book.data.id}
              bookId={book.data.id}
              nodes={nodes}
              structure={book.data.structure}
              selectedId={selected?.id}
              warnings={warnings}
            />
          ) : (
            <aside className={styles.sidebar}>
              <p className={styles.emptyTree} role={tree.error ? 'alert' : undefined}>
                {tree.error ? t('workspace.manuscriptLoadFailed') : t('common.loading')}
              </p>
            </aside>
          )}
          {focused ? null : <Resizer />}
          <main className={styles.main}>
            {selected && displayTitle && nodes ? (
              <EditorPanel
                bookId={book.data.id}
                nodeId={selected.id}
                displayTitle={displayTitle}
                display={book.data.display}
                bookWords={totalWords(nodes)}
                savedSectionWords={selected.wordCount}
              />
            ) : (
              <p className={styles.mainPlaceholder}>{t('workspace.selectSection')}</p>
            )}
          </main>
          {focused ? null : (
            <DetailsPanel
              bookId={book.data.id}
              node={selected}
              displayTitle={displayTitle}
              threads={analysis.threads}
              warnings={analysis.warnings}
            />
          )}
        </div>
      )}
      <NoticeBar />
      {exportGuard}
      {exporting ? (
        <ExportDialog
          scope={{ kind: 'book', bookId: book.data.id, title: book.data.title }}
          onClose={() => setExporting(false)}
        />
      ) : null}
      {replacing && nodes ? (
        <FindReplaceDialog
          bookId={book.data.id}
          nodes={nodes}
          structure={book.data.structure}
          onClose={() => setReplacing(false)}
        />
      ) : null}
      {editingStructure ? (
        <StructureDialog
          bookId={book.data.id}
          structure={book.data.structure}
          onClose={() => setEditingStructure(false)}
        />
      ) : null}
    </div>
  );
}

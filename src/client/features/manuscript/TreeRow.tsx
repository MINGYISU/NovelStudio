import * as ContextMenu from '@radix-ui/react-context-menu';
import { ChevronDown, ChevronRight, Plus } from 'lucide-react';
import { useEffect, useRef, type MouseEvent } from 'react';
import type { NodeRendererProps } from 'react-arborist';
import { useT } from '../../i18n/index.ts';
import { warningText } from '../foreshadow/warning-text.ts';
import { childKindOf, type TreeItem } from './build-items.ts';
import { addKeys } from './quick-add.ts';
import { useSectionWarnings, useSidebarActions } from './sidebar-context.ts';
import { TitleEditor } from './TitleEditor.tsx';
import styles from './manuscript.module.css';

const AUTO_EXPAND_MS = 600;

export function TreeRow({ node, style, dragHandle }: NodeRendererProps<TreeItem>) {
  const t = useT();
  const actions = useSidebarActions();
  const { node: section, displayTitle } = node.data;
  const warnings = useSectionWarnings(section.id);
  const childKind = childKindOf(section.kind);
  const hasChildren = (node.data.children?.length ?? 0) > 0;
  const kindName = (kind: typeof section.kind) => t(`kind.${kind}`).toLowerCase();
  const addAfter = t('manuscript.tree.addAfter', { kind: kindName(section.kind) });
  const addInside = childKind
    ? t('manuscript.tree.addInside', { kind: kindName(childKind) })
    : null;
  const afterHint = `${addAfter} (${addKeys('after')})`;
  const insideHint = addInside ? `${addInside} (${addKeys('inside')})` : undefined;
  // An action that ends in the title field runs once the menu has closed; a closing menu would
  // otherwise take the focus back and end the edit at once.
  const afterMenu = useRef<(() => void) | null>(null);
  const quickAdd = (run: () => void) => (event: MouseEvent) => {
    event.stopPropagation();
    run();
  };

  // MOVE-10: hovering a collapsed parent during a drag opens it after a short delay.
  const hoveredClosed = node.willReceiveDrop && node.isClosed;
  const { tree, id } = node;
  useEffect(() => {
    if (!hoveredClosed) return;
    const timer = setTimeout(() => tree.open(id), AUTO_EXPAND_MS);
    return () => clearTimeout(timer);
  }, [hoveredClosed, tree, id]);

  const className = [
    styles.row,
    node.isSelected ? styles.rowSelected : '',
    node.willReceiveDrop ? styles.rowDropTarget : '',
    node.isDragging ? styles.rowDragging : '',
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <ContextMenu.Root>
      <ContextMenu.Trigger asChild>
        <div style={style} onContextMenu={() => node.select()}>
          <div
            ref={dragHandle}
            className={className}
            title={section.synopsis || undefined}
            data-testid="tree-row"
            data-node-id={section.id}
            onDoubleClick={() => void node.edit()}
          >
            {hasChildren ? (
              <button
                type="button"
                className={styles.fold}
                aria-label={
                  node.isOpen ? t('manuscript.tree.collapse') : t('manuscript.tree.expand')
                }
                onClick={(e) => {
                  e.stopPropagation();
                  node.toggle();
                }}
                onDoubleClick={(e) => e.stopPropagation()}
              >
                <ChevronRight size={14} className={node.isOpen ? styles.foldOpen : undefined} />
              </button>
            ) : (
              <span className={styles.foldSpacer} />
            )}
            <span
              className={`${styles.dot} ${styles[`status_${section.status}`]}`}
              role="img"
              aria-label={t('manuscript.tree.status', { status: t(`status.${section.status}`) })}
            />
            {node.isEditing ? (
              <TitleEditor node={node} placeholder={displayTitle} onRename={actions.rename} />
            ) : (
              <>
                <span
                  className={`${styles.title} ${section.numbered || section.title ? '' : styles.untitled}`}
                  data-kind={section.kind}
                >
                  {displayTitle}
                </span>
                {warnings && warnings.length > 0 ? (
                  <span
                    className={`${styles.badge} ${warnings.some((w) => w.level === 'warning') ? '' : styles.badgeInfo}`}
                    data-testid="foreshadow-badge"
                    data-kinds={warnings.map((w) => w.kind).join(' ')}
                    title={warnings.map((w) => warningText(t, w)).join('\n')}
                    role="img"
                    aria-label={t('manuscript.tree.warnings', { count: warnings.length })}
                  >
                    {warnings.length}
                  </span>
                ) : null}
                <span className={styles.words}>
                  {t('manuscript.tree.words', { count: section.wordCount })}
                </span>
                {/* Quick add (TREE-12). Tab indents in the tree, so the keyboard uses shortcuts. */}
                <span className={styles.rowActions} onDoubleClick={(e) => e.stopPropagation()}>
                  <button
                    type="button"
                    tabIndex={-1}
                    className={styles.rowAction}
                    aria-label={addAfter}
                    title={afterHint}
                    onClick={quickAdd(() => actions.createSibling(section))}
                  >
                    <ChevronDown size={14} />
                  </button>
                  {addInside ? (
                    <button
                      type="button"
                      tabIndex={-1}
                      className={styles.rowAction}
                      aria-label={addInside}
                      title={insideHint}
                      onClick={quickAdd(() => actions.createChild(section))}
                    >
                      <Plus size={14} />
                    </button>
                  ) : null}
                </span>
              </>
            )}
          </div>
        </div>
      </ContextMenu.Trigger>
      <ContextMenu.Portal>
        <ContextMenu.Content
          className={styles.menu}
          onCloseAutoFocus={(event) => {
            const run = afterMenu.current;
            if (!run) return;
            afterMenu.current = null;
            event.preventDefault();
            run();
          }}
        >
          <ContextMenu.Item
            className={styles.menuItem}
            onSelect={() => {
              afterMenu.current = () => actions.createSibling(section);
            }}
          >
            {t('manuscript.tree.newAfter', { kind: t(`kind.${section.kind}`).toLowerCase() })}
          </ContextMenu.Item>
          <ContextMenu.Item
            className={styles.menuItem}
            disabled={childKind === null}
            onSelect={() => {
              afterMenu.current = () => actions.createChild(section);
            }}
          >
            {t('manuscript.tree.newInside', {
              kind: childKind ? t(`kind.${childKind}`).toLowerCase() : t('manuscript.tree.child'),
            })}
          </ContextMenu.Item>
          <ContextMenu.Item
            className={styles.menuItem}
            onSelect={() => {
              afterMenu.current = () => void node.edit();
            }}
          >
            {t('common.rename')}
            {/* eslint-disable-next-line no-restricted-syntax -- keyboard key name */}
            <span className={styles.shortcut}>F2</span>
          </ContextMenu.Item>
          <ContextMenu.Item className={styles.menuItem} onSelect={() => actions.duplicate(section)}>
            {t('common.duplicate')}
          </ContextMenu.Item>
          <ContextMenu.Item
            className={styles.menuItem}
            onSelect={() => actions.setNumbered(section, !section.numbered)}
          >
            {section.numbered ? t('manuscript.tree.unnumber') : t('manuscript.tree.number')}
          </ContextMenu.Item>
          <ContextMenu.Separator className={styles.menuSeparator} />
          <ContextMenu.Item
            className={`${styles.menuItem} ${styles.menuDanger}`}
            onSelect={() => actions.trash(section)}
          >
            {t('manuscript.tree.moveToTrash')}
          </ContextMenu.Item>
        </ContextMenu.Content>
      </ContextMenu.Portal>
    </ContextMenu.Root>
  );
}

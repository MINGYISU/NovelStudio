import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import type { NodeApi } from 'react-arborist';
import { NODE_TITLE_MAX } from '../../../shared/schemas/node.ts';
import { useT } from '../../i18n/index.ts';
import type { TreeItem } from './build-items.ts';
import { useGuarded } from '../automation/guard-store.ts';
import { titleHold, useUnsavedHold } from '../automation/unsaved-registry.ts';
import { initialTitle, titleKeyAction, useTitleDrafts } from './title-edit.ts';
import styles from './manuscript.module.css';

interface TitleEditorProps {
  node: NodeApi<TreeItem>;
  placeholder: string;
  /** Resolves false when the title could not be saved. */
  onRename: (nodeId: string, title: string) => Promise<boolean>;
}

/** The inline title field of a row (TREE-06, TREE-13). It stays open until the save succeeds. */
export function TitleEditor({ node, placeholder, onRename }: TitleEditorProps) {
  const t = useT();
  const { id, title } = node.data.node;
  const input = useRef<HTMLInputElement>(null);
  const [base, setBase] = useState(title);
  const [value, setValue] = useState(() =>
    initialTitle(useTitleDrafts.getState().drafts, id, title),
  );
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  // A field nothing was typed in follows a rename made elsewhere.
  if (title !== base && value.trim() === base) {
    setBase(title);
    setValue(title);
  }
  useUnsavedHold(titleHold(id), value.trim() !== base);
  const held = useGuarded('titles', id);
  const busy = useRef(false);
  const finished = useRef(false);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    input.current?.focus();
    input.current?.select();
    return () => {
      mounted.current = false;
    };
  }, []);

  const close = () => {
    finished.current = true;
    // Another row may be in edit mode by now; its editor is not this one's to close.
    if (!mounted.current) return;
    // Only a keyboard commit returns focus to the row. When the writer has already clicked
    // elsewhere (into the text, say), `reset` would pull the focus back into the tree.
    if (document.activeElement === input.current) node.reset();
    else node.tree.dispatch({ type: 'EDIT', id: null });
  };

  const save = (fromBlur: boolean) => {
    if (finished.current || busy.current) return;
    const next = value.trim();
    if (next === base) {
      useTitleDrafts.getState().discard(id);
      close();
      return;
    }
    // Leaving the field after a failure does not retry by itself; Enter does.
    if (fromBlur && value === failed) return;
    busy.current = true;
    setSaving(true);
    void onRename(id, next).then((saved) => {
      busy.current = false;
      if (saved) close();
      else {
        setSaving(false);
        setFailed(value);
      }
    });
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    event.stopPropagation();
    const action = titleKeyAction(event.nativeEvent);
    if (!action) return;
    event.preventDefault();
    if (action === 'save') save(false);
    else if (!busy.current) {
      useTitleDrafts.getState().discard(id);
      close();
    }
  };

  return (
    <input
      ref={input}
      className={styles.renameInput}
      aria-label={t('manuscript.tree.sectionTitle')}
      aria-invalid={failed !== null && !saving}
      value={value}
      readOnly={saving || held}
      maxLength={NODE_TITLE_MAX}
      placeholder={placeholder}
      onChange={(e) => setValue(e.target.value)}
      onKeyDown={onKeyDown}
      onBlur={() => save(true)}
      onClick={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
    />
  );
}

import { Search } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { searchEntries } from '../../../shared/codex.ts';
import type { CodexCategory, CodexEntry } from '../../../shared/schemas/codex.ts';
import { useCodex, useSeedCodex } from '../../api/codex.ts';
import { Button, uiStyles } from '../../components/ui.tsx';
import { useT } from '../../i18n/index.ts';
import { useGuardStore } from '../automation/guard-store.ts';
import { CategoryList } from './CategoryList.tsx';
import styles from './codex.module.css';
import { EntryCard } from './EntryCard.tsx';
import { EntryEditor } from './EntryEditor.tsx';
import { reportCodexError } from './errors.ts';
import { EntryGrid } from './EntryGrid.tsx';

const NONE: CodexCategory[] = [];
const NONE_ENTRIES: CodexEntry[] = [];

interface CodexViewProps {
  bookId: string;
  entryId: string | undefined;
}

/** The Codex view: categories on the left, cards or the entry editor on the right, search on top. */
export function CodexView({ bookId, entryId }: CodexViewProps) {
  const t = useT();
  const navigate = useNavigate();
  const codex = useCodex(bookId);
  const seed = useSeedCodex(bookId);
  const [categoryId, setCategoryId] = useState<string | undefined>();
  const [openedEntryId, setOpenedEntryId] = useState<string | undefined>();
  const [query, setQuery] = useState('');
  const reloads = useGuardStore((s) => s.reloads);

  const data = codex.data;

  const categories = data?.categories ?? NONE;
  const entries = data?.entries ?? NONE_ENTRIES;
  const entry = entryId ? entries.find((e) => e.id === entryId) : undefined;
  // Leaving an entry returns to its own category, not the first one.
  if (entry && entry.id !== openedEntryId) {
    setOpenedEntryId(entry.id);
    setCategoryId(entry.categoryId);
  }
  const activeId = entry?.categoryId ?? categoryId ?? categories[0]?.id;
  const category = categories.find((c) => c.id === activeId);

  const counts = useMemo(() => {
    const map = new Map<string, number>();
    for (const e of entries) map.set(e.categoryId, (map.get(e.categoryId) ?? 0) + 1);
    return map;
  }, [entries]);
  const results = useMemo(() => searchEntries(entries, query), [entries, query]);
  const names = useMemo(() => new Map(categories.map((c) => [c.id, c.name])), [categories]);

  if (codex.isPending) return <p className={styles.empty}>{t('common.loading')}</p>;
  if (codex.error || !data) {
    return (
      <p className={styles.empty} role="alert">
        {t('codex.loadFailed')}
      </p>
    );
  }

  const selectCategory = (id: string) => {
    setCategoryId(id);
    setQuery('');
    if (entryId) navigate(`/book/${bookId}/codex`);
  };

  const searching = query.trim() !== '' && !entryId;
  return (
    <div className={styles.codex}>
      <CategoryList
        bookId={bookId}
        categories={categories}
        counts={counts}
        selectedId={activeId}
        onSelect={selectCategory}
      />
      <section className={styles.main} aria-label={t('codex.title')}>
        <div className={styles.mainHeader}>
          <h2 className={styles.mainTitle}>{t('codex.title')}</h2>
          <div className={styles.search}>
            <Search size={14} />
            <input
              className={uiStyles.input}
              type="search"
              aria-label={t('codex.search.label')}
              placeholder={t('codex.search.placeholder')}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => e.key === 'Escape' && setQuery('')}
            />
          </div>
        </div>
        {entryId ? (
          entry ? (
            <div className={styles.scroll}>
              <EntryEditor
                // A change from the command line is read into a fresh editor (CLI-07).
                key={`${entry.id}:${reloads[entry.id] ?? 0}`}
                bookId={bookId}
                entry={entry}
                category={categories.find((c) => c.id === entry.categoryId)}
              />
            </div>
          ) : (
            <div className={styles.scroll}>
              <p className={styles.empty}>
                {t('codex.entryMissing')}{' '}
                <Link to={`/book/${bookId}/codex`}>{t('codex.backToCodex')}</Link>
              </p>
            </div>
          )
        ) : searching ? (
          <div className={styles.scroll}>
            {results.length === 0 ? (
              <p className={styles.empty}>{t('codex.search.noMatch', { query: query.trim() })}</p>
            ) : (
              <ul className={styles.grid} aria-label={t('codex.searchResults')}>
                {results.map((e) => (
                  <EntryCard key={e.id} entry={e} categoryName={names.get(e.categoryId)} />
                ))}
              </ul>
            )}
          </div>
        ) : category ? (
          <EntryGrid
            key={category.id}
            bookId={bookId}
            category={category}
            entries={entries.filter((e) => e.categoryId === category.id)}
          />
        ) : (
          <div className={styles.scroll}>
            {categories.length === 0 ? (
              // CDX-01: defaults come with a new book; an empty Codex stays empty until asked.
              <div className={styles.empty}>
                <p>{t('codex.empty.noCategories')}</p>
                <Button
                  disabled={seed.isPending}
                  onClick={() =>
                    seed.mutate(undefined, {
                      onError: reportCodexError(t('codex.addDefaults.failed')),
                    })
                  }
                >
                  {t('codex.addDefaults')}
                </Button>
              </div>
            ) : (
              <p className={styles.empty}>{t('codex.empty.addCategory')}</p>
            )}
          </div>
        )}
      </section>
    </div>
  );
}

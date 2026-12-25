import { useMemo, useState, type FormEvent } from 'react';
import { useCreateBook, useUpdateBook } from '../../api/books.ts';
import { Button, Dialog, Field, FormError, uiStyles } from '../../components/ui.tsx';
import { COVER_ILLUSTRATIONS, type CoverStyle } from '../../../shared/schemas/cover.ts';
import { AUTHOR_MAX, DESCRIPTION_MAX, TITLE_MAX, type Book } from '../../../shared/schemas/book.ts';
import { apiErrorMessage, useT } from '../../i18n/index.ts';
import { BookCover } from './BookCover.tsx';
import { CoverPicker } from './CoverPicker.tsx';
import styles from './library.module.css';

interface DialogProps {
  onClose: () => void;
}

/** A local address for a picked file, so it can be shown before it is uploaded. */
function usePreview(cover: File | null | undefined): string | null | undefined {
  return useMemo(
    () => (cover instanceof File ? URL.createObjectURL(cover) : cover === null ? null : undefined),
    [cover],
  );
}

/** Create blank (LIB-03): only the title is needed; a cover is already picked. */
export function CreateBookDialog({
  onClose,
  onCreated,
}: DialogProps & { onCreated?: (book: Book) => void }) {
  const t = useT();
  const [title, setTitle] = useState('');
  const [author, setAuthor] = useState('');
  // A different picture each time, so that shelves do not fill with the same one.
  const [style, setStyle] = useState<CoverStyle>(
    () => COVER_ILLUSTRATIONS[Math.floor(Math.random() * COVER_ILLUSTRATIONS.length)]!,
  );
  const [file, setFile] = useState<File | null>(null);
  // Set once the book exists but its picture did not upload: trying again must not make a second.
  const [created, setCreated] = useState<Book | null>(null);
  const create = useCreateBook();
  const update = useUpdateBook();
  const previewUrl = usePreview(file);

  const finish = (book: Book) => {
    onClose();
    onCreated?.(book);
  };
  const upload = (book: Book, picture: File) =>
    update.mutate({ id: book.id, patch: {}, cover: picture }, { onSuccess: finish });

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (created) {
      if (file) upload(created, file);
      else finish(created);
      return;
    }
    create.mutate(
      { title, author: author.trim() || undefined, coverStyle: style },
      {
        onSuccess: (book) => {
          if (!file) return finish(book);
          setCreated(book);
          upload(book, file);
        },
      },
    );
  };

  const error = create.error ?? update.error;
  const busy = create.isPending || update.isPending;

  return (
    <Dialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={t('library.createDialog.title')}
      wide
    >
      <form onSubmit={submit}>
        <div className={styles.bookForm}>
          <div className={styles.formPreview}>
            <BookCover
              book={{ id: 'new', title: title.trim(), coverUrl: null, coverStyle: style }}
              previewUrl={previewUrl}
            />
          </div>
          <div className={styles.formFields}>
            <Field label={t('library.dialog.titleField')}>
              <input
                className={uiStyles.input}
                value={title}
                maxLength={TITLE_MAX}
                onChange={(e) => setTitle(e.target.value)}
                disabled={created !== null}
                autoFocus
                required
              />
            </Field>
            <Field label={t('library.dialog.author')}>
              <input
                className={uiStyles.input}
                value={author}
                maxLength={AUTHOR_MAX}
                disabled={created !== null}
                onChange={(e) => setAuthor(e.target.value)}
              />
            </Field>
            <CoverPicker
              style={style}
              hasImage={file !== null}
              onStyle={(next) => {
                setStyle(next);
                setFile(null);
              }}
              onFile={setFile}
              onRemoveImage={() => setFile(null)}
            />
          </div>
        </div>
        {created && update.error ? (
          <p className={uiStyles.description}>{t('library.createDialog.coverFailed')}</p>
        ) : null}
        <FormError message={error ? apiErrorMessage(error) : null} />
        <div className={uiStyles.actions}>
          <Button onClick={onClose}>{t('common.cancel')}</Button>
          <Button type="submit" variant="primary" disabled={!title.trim() || busy}>
            {t('common.create')}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

/** Edit metadata and cover (LIB-05). The server decides which files are valid covers. */
export function EditBookDialog({ book, onClose }: DialogProps & { book: Book }) {
  const t = useT();
  const [title, setTitle] = useState(book.title);
  const [author, setAuthor] = useState(book.author);
  const [description, setDescription] = useState(book.description);
  // undefined = keep, null = remove, File = replace
  const [cover, setCover] = useState<File | null | undefined>(undefined);
  const [style, setStyle] = useState(book.coverStyle);
  const update = useUpdateBook();
  const previewUrl = usePreview(cover);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const coverStyle = style === book.coverStyle ? undefined : style;
    update.mutate(
      { id: book.id, patch: { title, author, description, coverStyle }, cover },
      { onSuccess: onClose },
    );
  };

  const hasImage = cover === undefined ? book.coverUrl !== null : cover !== null;

  return (
    <Dialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={t('library.editDialog.title')}
      wide
    >
      <form onSubmit={submit}>
        <div className={styles.bookForm}>
          <div className={styles.formPreview}>
            <BookCover
              book={{ id: book.id, title, coverUrl: book.coverUrl, coverStyle: style }}
              previewUrl={previewUrl}
            />
          </div>
          <div className={styles.formFields}>
            <Field label={t('library.dialog.titleField')}>
              <input
                className={uiStyles.input}
                value={title}
                maxLength={TITLE_MAX}
                onChange={(e) => setTitle(e.target.value)}
                required
              />
            </Field>
            <Field label={t('library.dialog.author')}>
              <input
                className={uiStyles.input}
                value={author}
                maxLength={AUTHOR_MAX}
                onChange={(e) => setAuthor(e.target.value)}
              />
            </Field>
            <Field label={t('library.dialog.description')}>
              <textarea
                className={uiStyles.input}
                rows={3}
                value={description}
                maxLength={DESCRIPTION_MAX}
                onChange={(e) => setDescription(e.target.value)}
              />
            </Field>
            <CoverPicker
              style={style}
              hasImage={hasImage}
              onStyle={(next) => {
                setStyle(next);
                // A chosen design takes the place of the picture.
                setCover(book.coverUrl ? null : undefined);
              }}
              onFile={setCover}
              onRemoveImage={() => setCover(null)}
            />
          </div>
        </div>
        <FormError message={update.error ? apiErrorMessage(update.error) : null} />
        <div className={uiStyles.actions}>
          <Button onClick={onClose}>{t('common.cancel')}</Button>
          <Button type="submit" variant="primary" disabled={!title.trim() || update.isPending}>
            {t('common.save')}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

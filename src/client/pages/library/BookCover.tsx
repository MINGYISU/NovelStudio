import type { Book } from '../../../shared/schemas/book.ts';
import {
  COVER_ILLUSTRATIONS,
  type CoverColor,
  type CoverIllustration,
  type CoverStyle,
} from '../../../shared/schemas/cover.ts';
import { coverColors } from '../../../shared/cover-color.ts';
import { useT } from '../../i18n/index.ts';
import { ART_TITLE_COLORS, COLOR_COVERS, CoverArt } from './cover-art.tsx';
import styles from './library.module.css';

interface BookCoverProps {
  book: Pick<Book, 'id' | 'title' | 'coverUrl' | 'coverStyle'>;
  /** Overrides the stored cover, e.g. a local preview. */
  previewUrl?: string | null;
}

const isIllustration = (style: CoverStyle): style is CoverIllustration =>
  (COVER_ILLUSTRATIONS as readonly string[]).includes(style);

/** The artwork of a built-in cover, without a title: also the swatches of the picker. */
export function CoverFace({ style }: { style: CoverStyle }) {
  return isIllustration(style) ? (
    <CoverArt art={style} className={styles.art} />
  ) : (
    <span className={styles.plain} style={{ background: COLOR_COVERS[style].background }} />
  );
}

/**
 * The uploaded cover; else the built-in one the writer chose; else the title on a colour derived
 * from the book ID (LIB-04).
 */
export function BookCover({ book, previewUrl }: BookCoverProps) {
  const t = useT();
  const url = previewUrl === undefined ? book.coverUrl : previewUrl;
  if (url)
    return (
      <img className={styles.cover} src={url} alt={t('library.cover.alt', { title: book.title })} />
    );
  const style = book.coverStyle;
  const art = style && isIllustration(style) ? style : null;
  const colors = art
    ? { background: undefined, foreground: ART_TITLE_COLORS[art] }
    : style
      ? COLOR_COVERS[style as CoverColor]
      : coverColors(book.id);
  return (
    <div
      className={`${styles.cover} ${styles.generated} ${art ? styles.illustrated : ''}`}
      style={{ background: colors.background, color: colors.foreground }}
      role="img"
      aria-label={t('library.cover.generatedLabel', { title: book.title })}
      data-cover={style ?? 'auto'}
    >
      {art ? <CoverArt art={art} className={styles.art} /> : null}
      <span className={styles.coverTitle} data-long={book.title.length > 30}>
        {book.title}
      </span>
    </div>
  );
}

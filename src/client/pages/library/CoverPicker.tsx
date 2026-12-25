import { ImageUp } from 'lucide-react';
import { useRef } from 'react';
import {
  COVER_COLORS,
  COVER_ILLUSTRATIONS,
  type CoverStyle,
} from '../../../shared/schemas/cover.ts';
import { Button } from '../../components/ui.tsx';
import { useT } from '../../i18n/index.ts';
import { CoverFace } from './BookCover.tsx';
import styles from './library.module.css';

const IMAGE_TYPES = 'image/png,image/jpeg,image/webp,image/gif';

interface CoverPickerProps {
  /** The built-in cover in effect, or `null` when a picture or the automatic cover is used. */
  style: CoverStyle | null;
  hasImage: boolean;
  onStyle: (style: CoverStyle) => void;
  onFile: (file: File) => void;
  onRemoveImage: () => void;
}

/** Built-in illustrations and plain colours, or a picture of the writer's own (LIB-03, LIB-05). */
export function CoverPicker(props: CoverPickerProps) {
  const t = useT();
  const fileInput = useRef<HTMLInputElement>(null);

  const group = (label: string, options: readonly CoverStyle[], className: string | undefined) => (
    <fieldset className={styles.pickerGroup}>
      <legend>{label}</legend>
      <div className={className}>
        {options.map((option) => (
          <label key={option} className={styles.swatch} title={t(`cover.${option}`)}>
            <input
              type="radio"
              name="cover-style"
              aria-label={t(`cover.${option}`)}
              checked={!props.hasImage && props.style === option}
              onChange={() => props.onStyle(option)}
            />
            <CoverFace style={option} />
          </label>
        ))}
      </div>
    </fieldset>
  );

  return (
    <div className={styles.picker}>
      {group(t('library.dialog.illustrations'), COVER_ILLUSTRATIONS, styles.artGrid)}
      {group(t('library.dialog.colors'), COVER_COLORS, styles.colorGrid)}
      <div className={styles.coverButtons}>
        <input
          ref={fileInput}
          className={styles.hiddenInput}
          type="file"
          accept={IMAGE_TYPES}
          aria-label={t('library.dialog.coverFile')}
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) props.onFile(file);
            e.target.value = '';
          }}
        />
        <Button onClick={() => fileInput.current?.click()}>
          <ImageUp size={18} />
          {props.hasImage ? t('library.dialog.replaceCover') : t('library.dialog.uploadCover')}
        </Button>
        {props.hasImage ? (
          <Button onClick={props.onRemoveImage}>{t('library.dialog.removeCover')}</Button>
        ) : null}
      </div>
    </div>
  );
}

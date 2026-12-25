import { z } from 'zod';

/** LIB-04: the built-in covers a book can use instead of an uploaded picture. */
export const COVER_ILLUSTRATIONS = [
  'lighthouse',
  'mountains',
  'moon',
  'forest',
  'city',
  'waves',
  'desert',
  'blossom',
] as const;
export const COVER_COLORS = [
  'ink',
  'navy',
  'teal',
  'pine',
  'ochre',
  'wine',
  'plum',
  'paper',
] as const;
export const COVER_STYLES = [...COVER_ILLUSTRATIONS, ...COVER_COLORS] as const;
export const coverStyleSchema = z.enum(COVER_STYLES);
export type CoverIllustration = (typeof COVER_ILLUSTRATIONS)[number];
export type CoverColor = (typeof COVER_COLORS)[number];
export type CoverStyle = z.infer<typeof coverStyleSchema>;

/** As kept in `books.settings.cover`. */
export const coverSettingsSchema = z.object({ style: coverStyleSchema });

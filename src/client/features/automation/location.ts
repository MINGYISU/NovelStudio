import { PAGES, VIEWS, type View } from '../../../shared/schemas/window-control.ts';

export interface Place {
  page: (typeof PAGES)[number];
  bookId: string | null;
  sectionId: string | null;
}

/** What an address of the app shows; unknown addresses lead to the library, as the routes do. */
export function describePath(pathname: string): Place {
  const [first, bookId, view, item] = pathname.split('/').filter(Boolean);
  if (first === 'book' && bookId && VIEWS.includes(view as View)) {
    return {
      page: view as View,
      bookId,
      sectionId: view === 'manuscript' ? (item ?? null) : null,
    };
  }
  const page = first === 'trash' || first === 'settings' ? first : 'library';
  return { page, bookId: null, sectionId: null };
}

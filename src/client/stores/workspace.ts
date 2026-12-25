import { create } from 'zustand';

const SIDEBAR_KEY = 'novelstudio.sidebarWidth';
const ANCHORS_KEY = 'novelstudio.showAnchors';
const NOTES_KEY = 'novelstudio.showNotes';
export const SIDEBAR_MIN = 200;
export const SIDEBAR_MAX = 560;
const SIDEBAR_DEFAULT = 280;

export function clampSidebarWidth(width: number): number {
  return Math.min(SIDEBAR_MAX, Math.max(SIDEBAR_MIN, Math.round(width)));
}

function readSidebarWidth(): number {
  try {
    const raw = Number(localStorage.getItem(SIDEBAR_KEY));
    return Number.isFinite(raw) && raw > 0 ? clampSidebarWidth(raw) : SIDEBAR_DEFAULT;
  } catch {
    return SIDEBAR_DEFAULT;
  }
}

/** Marker toggles are remembered per browser; both start on. */
function readToggle(key: string): boolean {
  try {
    return localStorage.getItem(key) !== 'off';
  } catch {
    return true;
  }
}

export interface Notice {
  id: number;
  /** When the notice was raised (ms since the epoch). */
  at: number;
  tone: 'error' | 'info';
  message: string;
  action?: { label: string; run: () => void };
}

/** Where a section was before its last move; undoing moves it back (MOVE-11, single level). */
export interface UndoableMove {
  bookId: string;
  nodeId: string;
  parentId: string | null;
  index: number;
}

interface WorkspaceState {
  sidebarWidth: number;
  setSidebarWidth: (width: number) => void;
  /** FS-08: whether anchored text is highlighted in the editor. */
  showAnchors: boolean;
  setShowAnchors: (show: boolean) => void;
  /** NOTE-03: whether text with a private note is underlined in the editor. */
  showNotes: boolean;
  setShowNotes: (show: boolean) => void;
  notice: Notice | null;
  notify: (notice: Omit<Notice, 'id' | 'at'>) => void;
  dismissNotice: () => void;
  lastMove: UndoableMove | null;
  setLastMove: (move: UndoableMove | null) => void;
  /** A freshly created section whose title should open for inline rename. */
  pendingEditId: string | null;
  setPendingEditId: (id: string | null) => void;
  /** The story map last open per book, so the Story Maps tab returns to it. */
  lastMapByBook: Record<string, string>;
  setLastMap: (bookId: string, mapId: string) => void;
  /** WS-03: hides the top bar, sidebar and right panel. Never persisted: a reload starts normal. */
  focusMode: boolean;
  setFocusMode: (on: boolean) => void;
  /** Bumped when section text changed on the server behind the editor's back (find & replace). */
  contentEpoch: number;
  bumpContentEpoch: () => void;
}

let noticeCounter = 0;

export const useWorkspaceStore = create<WorkspaceState>((set) => ({
  sidebarWidth: readSidebarWidth(),
  setSidebarWidth: (width) => {
    const next = clampSidebarWidth(width);
    try {
      localStorage.setItem(SIDEBAR_KEY, String(next));
    } catch {
      // Width is a convenience only; ignore storage failures.
    }
    set({ sidebarWidth: next });
  },
  showNotes: readToggle(NOTES_KEY),
  setShowNotes: (showNotes) => {
    try {
      localStorage.setItem(NOTES_KEY, showNotes ? 'on' : 'off');
    } catch {
      // The toggle is a convenience only; ignore storage failures.
    }
    set({ showNotes });
  },
  showAnchors: readToggle(ANCHORS_KEY),
  setShowAnchors: (showAnchors) => {
    try {
      localStorage.setItem(ANCHORS_KEY, showAnchors ? 'on' : 'off');
    } catch {
      // The toggle is a convenience only; ignore storage failures.
    }
    set({ showAnchors });
  },
  notice: null,
  notify: (notice) => set({ notice: { ...notice, id: ++noticeCounter, at: Date.now() } }),
  dismissNotice: () => set({ notice: null }),
  lastMove: null,
  setLastMove: (lastMove) => set({ lastMove }),
  pendingEditId: null,
  setPendingEditId: (pendingEditId) => set({ pendingEditId }),
  lastMapByBook: {},
  setLastMap: (bookId, mapId) =>
    set((state) => ({ lastMapByBook: { ...state.lastMapByBook, [bookId]: mapId } })),
  focusMode: false,
  setFocusMode: (focusMode) => set({ focusMode }),
  contentEpoch: 0,
  bumpContentEpoch: () => set((state) => ({ contentEpoch: state.contentEpoch + 1 })),
}));

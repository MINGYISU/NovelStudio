import { passagePositions, projectDoc } from '../../shared/passage.ts';
import type {
  ActionOutcome,
  ActionRequest,
  WindowAction,
  WindowCommand,
} from '../../shared/schemas/window-control.ts';
import type { ErrorCode } from '../../shared/error-codes.ts';
import { ApiError } from '../errors.ts';
import { parseStoredContent, type AutomationReadService } from './automation-read.ts';
import type { LibraryService } from './library.ts';
import type { ConnectedWindow, WindowHub } from './window-hub.ts';

type Enabled = Extract<ConnectedWindow, { control: true }>;

const REFUSALS: Record<Exclude<ActionOutcome, 'done'>, [ErrorCode, string]> = {
  control_off: ['CONTROL_DISABLED', 'Command control is off in that window.'],
  busy: [
    'WINDOW_BUSY',
    'That window has unsaved work, an open dialog or typing in progress. It was left as it was.',
  ],
  stale: ['STALE_REVISION', 'The text changed since it was found. Search again.'],
  wrong_view: [
    'WINDOW_CANNOT_SHOW',
    'This does not apply to what that window shows. Open a book or its manuscript first.',
  ],
  not_shown: ['WINDOW_CANNOT_SHOW', 'The window could not show it.'],
};

const refuse = (code: ErrorCode, message: string, status = 409): ApiError =>
  new ApiError(status, code, message);

/** Lets the command line see the open windows and show something in one of them (CLI-05, CLI-06). */
export class WindowControlService {
  constructor(
    private readonly deps: {
      library: LibraryService;
      read: AutomationReadService;
      hub: WindowHub;
      isStopping: () => boolean;
    },
  ) {}

  /** Windows with command control on; the others are only counted. */
  async list() {
    const { windows, silent } = await this.deps.hub.rollCall();
    const enabled = windows.filter((w): w is Enabled => w.control);
    return {
      windows: enabled.map((w) => this.describe(w)),
      notEnabled: windows.length - enabled.length,
      silent,
    };
  }

  async act({ windowId, action }: ActionRequest) {
    if (this.deps.isStopping()) {
      throw refuse('SERVER_STOPPING', 'The server is stopping.', 503);
    }
    // Checked first: a request that cannot work never disturbs a window.
    const command = this.resolve(action);
    const target = await this.choose(windowId);
    const answer = await this.deps.hub.act(target.connectionId, target.windowId, command);
    if (answer === 'gone') {
      throw refuse('WINDOW_NOT_FOUND', 'That window closed before it could be asked.', 404);
    }
    if (answer === null) {
      throw refuse(
        'UNKNOWN_OUTCOME',
        'The window was asked but did not answer, so it may or may not have done it. Look at the window before trying again.',
        504,
      );
    }
    if (answer.result !== 'done') {
      const [code, message] = REFUSALS[answer.result];
      throw refuse(code, message);
    }
    return { windowId: target.windowId, action: action.type, visible: answer.visible };
  }

  private describe({ windowId, page, bookId, sectionId, focusMode, visible, focused }: Enabled) {
    let bookTitle: string | null = null;
    let sectionTitle: string | null = null;
    if (bookId) {
      try {
        const tree = this.deps.read.tree(bookId);
        bookTitle = tree.title;
        sectionTitle = tree.sections.find((s) => s.id === sectionId)?.displayTitle ?? null;
      } catch {
        // A window can show an address whose book does not exist.
      }
    }
    return {
      windowId,
      page,
      bookId,
      bookTitle,
      sectionId,
      sectionTitle,
      focusMode,
      visible,
      focused,
    };
  }

  private resolve(action: WindowAction): WindowCommand {
    const { library, read } = this.deps;
    switch (action.type) {
      case 'view':
      case 'focus':
        return action;
      case 'open':
        library.requireLiveBook(action.bookId);
        return action;
      case 'navigate':
      case 'highlight': {
        const { node, row } = read.requireLiveSection(action.sectionId);
        library.requireLiveBook(node.bookId);
        if (action.type === 'navigate') {
          return { type: 'navigate', bookId: node.bookId, sectionId: node.id };
        }
        if (row.rev !== action.rev) {
          throw refuse('STALE_REVISION', 'The text changed since it was found. Search again.');
        }
        const doc = parseStoredContent(row);
        if (!doc) throw refuse('CONTENT_INVALID', 'The stored text is unreadable.', 500);
        const { rev, start, end } = action;
        if (!passagePositions(doc, start, end)) {
          throw refuse('PASSAGE_MISMATCH', 'That range is not a passage within one paragraph.');
        }
        const text = projectDoc(doc).text.slice(start, end);
        return {
          type: 'highlight',
          bookId: node.bookId,
          sectionId: node.id,
          rev,
          start,
          end,
          text,
        };
      }
    }
  }

  /** The named window, or the only one there can be. Never a guess. */
  private async choose(windowId: string | undefined): Promise<Enabled> {
    const { windows, silent } = await this.deps.hub.rollCall();
    const enabled = windows.filter((w): w is Enabled => w.control);
    if (windowId !== undefined) {
      const wanted = windowId.toLowerCase();
      const named = windows.filter((w) => w.windowId.startsWith(wanted));
      if (named.length > 1) {
        throw refuse('AMBIGUOUS_WINDOW', 'More than one window starts with that id.');
      }
      const [found] = named;
      if (!found)
        throw refuse(
          'WINDOW_NOT_FOUND',
          'No window with that id answered. See "windows list".',
          404,
        );
      if (!found.control) throw refuse(...REFUSALS.control_off);
      return found;
    }
    if (enabled.length === 0) {
      throw refuse(
        'NO_WINDOW',
        windows.length + silent === 0
          ? 'No window is open.'
          : 'No open window has command control on. Switch it on in the window to control.',
      );
    }
    if (enabled.length > 1 || silent > 0) {
      throw refuse(
        'AMBIGUOUS_WINDOW',
        silent > 0
          ? 'A window did not answer, so the target cannot be assumed. Name one with --window.'
          : 'Several windows can be controlled. Name one with --window; see "windows list".',
      );
    }
    return enabled[0]!;
  }
}

import type { ServerMessage } from '../../../shared/schemas/automation.ts';
import type {
  ActionOutcome,
  ActionResult,
  WindowCommand,
} from '../../../shared/schemas/window-control.ts';

/** What the window on screen can tell and do, kept apart from the rules for when to. */
export interface Screen {
  /** Command control is switched on in this window. */
  enabled(): boolean;
  /** Work that showing something else could lose, or typing in progress. */
  busy(): boolean;
  /** Sends what can be saved now; true when nothing is left unsaved. */
  save(deadline: number): Promise<boolean>;
  /** Shows it, and says how it went once it can be seen. */
  show(command: WindowCommand, deadline: number): Promise<ActionOutcome>;
  visible(): boolean;
}

export type ActMessage = Extract<ServerMessage, { type: 'act' }>;

/**
 * Carries out the requests addressed to this window, at most once each and one at a time (CLI-05,
 * CLI-06). A request for another window, or one that arrived too late, is ignored.
 */
export function createActionRunner(deps: {
  windowId: string;
  screen: Screen;
  report(result: ActionResult): void;
  now?: () => number;
}): (message: ActMessage) => Promise<void> {
  const { windowId, screen, report, now = Date.now } = deps;
  const seen = new Set<string>();
  let running = false;

  async function attempt({ command, expiresAt }: ActMessage): Promise<ActionOutcome> {
    if (!screen.enabled()) return 'control_off';
    if (screen.busy() || !(await screen.save(expiresAt))) return 'busy';
    // Saving took a while: the writer may have changed their mind, or typed again.
    if (!screen.enabled()) return 'control_off';
    if (screen.busy() || now() > expiresAt) return 'busy';
    return screen.show(command, expiresAt);
  }

  return async (message) => {
    const { requestId, expiresAt } = message;
    if (message.windowId !== windowId || seen.has(requestId) || now() > expiresAt) return;
    seen.add(requestId);
    const answer = (result: ActionOutcome) =>
      report({ requestId, windowId, result, visible: screen.visible() });
    if (running) return answer('busy');
    running = true;
    try {
      answer(await attempt(message));
    } catch (error) {
      console.error(error);
      answer('not_shown');
    } finally {
      running = false;
    }
  };
}

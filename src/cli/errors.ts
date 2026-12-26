/** Exit codes are part of the command contract (ARCHITECTURE §17.1). */
export const EXIT = {
  ok: 0,
  internal: 1,
  usage: 2,
  unavailable: 3,
  conflict: 4,
  refused: 5,
  unknown: 6,
} as const;

export class CliError extends Error {
  override name = 'CliError';

  constructor(
    readonly exit: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

export const usage = (message: string): CliError => new CliError(EXIT.usage, 'USAGE', message);

const CONFLICTS = new Set([
  'STALE_REVISION',
  'PRECONDITION_FAILED',
  'PASSAGE_MISMATCH',
  'EDITOR_BUSY',
  'EDITOR_UNCONFIRMED',
  'WINDOW_BUSY',
]);
const INVALID = new Set(['VALIDATION_ERROR', 'INVALID_REPLACEMENT', 'CONFIRM_ID_MISMATCH']);

export function serverError(status: number, code: string, message: string): CliError {
  let exit: number = EXIT.internal;
  if (code === 'SERVER_STOPPING') exit = EXIT.unavailable;
  else if (code === 'UNKNOWN_OUTCOME') exit = EXIT.unknown;
  else if (CONFLICTS.has(code)) exit = EXIT.conflict;
  else if (INVALID.has(code)) exit = EXIT.usage;
  else if (status >= 400 && status < 500) exit = EXIT.refused;
  return new CliError(exit, code, message);
}

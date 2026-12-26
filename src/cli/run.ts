import { parseArgs } from 'node:util';
import type { z } from 'zod';
import { errorResponseSchema } from '../shared/schemas/book.ts';
import { healthSchema } from '../shared/schemas/health.ts';
import { send, TransportError, type Call, type Reply } from './client.ts';
import { COMMANDS, OPTIONS, type Command, type Context, type Values } from './commands.ts';
import { CliError, EXIT, serverError, usage } from './errors.ts';
import { printable } from './output.ts';

export interface Io {
  out(text: string): void;
  err(text: string): void;
  /** Null when nothing is piped in. */
  readStdin(): Promise<string | null>;
}

const PRODUCTION_PORT = 4317;
const DEVELOPMENT_PORT = 4318;
const HEALTH_TIMEOUT_MS = 5_000;
const TIMEOUT_MS = 30_000;
/** A cold backup of a large library with its images takes a while. */
const BACKUP_TIMEOUT_MS = 10 * 60_000;

export const HELP = `NovelStudio command line. The app must be running.

Usage: npm run -s cli -- <command> [options]

${COMMANDS.map((c) => `  ${c.synopsis}${c.write ? '  *' : ''}`).join('\n')}

* changes something: give exactly one of --dry-run (preview) or --apply.

open, navigate, highlight, view and focus only change what a window shows. Switch command control
on in that window first. With several such windows, name one with --window <id>.

  --port <n>   Server port (default ${PRODUCTION_PORT}).
  --dev        Talk to the development server (port ${DEVELOPMENT_PORT}).
  --json       One JSON line: {"version":1,"ok":true,"data":…}

Exit codes: 0 ok, 1 unexpected error, 2 wrong usage, 3 server not available,
4 conflict (nothing changed), 5 refused, 6 unknown whether it was applied.
`;

interface Parsed {
  command: Command;
  args: string[];
  values: Values;
}

function parse(argv: readonly string[]): Parsed | 'help' {
  let values: Values;
  let positionals: string[];
  try {
    ({ values, positionals } = parseArgs({
      args: [...argv],
      options: OPTIONS,
      allowPositionals: true,
    }));
  } catch (error) {
    throw usage(error instanceof Error ? error.message : String(error));
  }
  if (values.help || positionals.length === 0) return 'help';

  const two = positionals.slice(0, 2).join(' ');
  const command =
    COMMANDS.find((c) => c.name === two) ?? COMMANDS.find((c) => c.name === positionals[0]);
  if (!command) throw usage(`Unknown command: ${two}. Run with --help.`);

  const args = positionals.slice(command.name.split(' ').length);
  if (args.length !== command.args.length) throw usage(`Usage: ${command.synopsis}`);

  const allowed = new Set<string>([
    'port',
    'dev',
    'json',
    ...(command.write ? ['dry-run', 'apply'] : []),
    ...command.options,
  ]);
  const extra = Object.keys(values).find((name) => !allowed.has(name));
  if (extra) throw usage(`--${extra} does not apply to "${command.name}".`);
  if (command.write && Boolean(values.apply) === Boolean(values['dry-run'])) {
    throw usage('Give exactly one of --dry-run or --apply.');
  }
  return { command, args, values };
}

function portOf(values: Values): number {
  if (typeof values.port !== 'string') return values.dev ? DEVELOPMENT_PORT : PRODUCTION_PORT;
  const port = Number(values.port);
  if (!/^\d+$/.test(values.port) || port < 1 || port > 65535) {
    throw usage('--port must be between 1 and 65535.');
  }
  return port;
}

const unavailable = (message: string) =>
  new CliError(EXIT.unavailable, 'SERVER_UNAVAILABLE', message);

const unknownOutcome = () =>
  new CliError(
    EXIT.unknown,
    'UNKNOWN_OUTCOME',
    'The request was sent but no usable answer came back, so it may or may not have been applied. Read the current state before trying again.',
  );

function json(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

/** Makes sure the program on that port is NovelStudio in the expected mode before talking to it. */
async function checkServer(port: number, dev: boolean): Promise<void> {
  let reply: Reply;
  try {
    reply = await send(port, { method: 'GET', path: '/api/health' }, HEALTH_TIMEOUT_MS);
  } catch {
    throw unavailable(`NovelStudio is not answering on port ${port}. Start it first.`);
  }
  const health = healthSchema.safeParse(json(reply.body));
  if (reply.status !== 200 || !health.success) {
    throw unavailable(`What answers on port ${port} is not this version of NovelStudio.`);
  }
  const expected = dev ? 'development' : 'production';
  if (health.data.mode !== expected) {
    throw unavailable(
      `The server on port ${port} runs in ${health.data.mode} mode, not ${expected}. ${dev ? 'Leave out --dev.' : 'Add --dev if that is the one you mean.'}`,
    );
  }
}

/** The body of a successful reply, or the error it stands for. */
async function request(
  port: number,
  call: Call,
  writing: boolean,
  timeoutMs: number,
): Promise<Reply> {
  let reply: Reply;
  try {
    reply = await send(port, call, timeoutMs);
  } catch (error) {
    if (!(error instanceof TransportError)) throw error;
    if (writing && error.sent) throw unknownOutcome();
    throw unavailable(`Cannot reach the server: ${error.message}`);
  }
  if (reply.status === 200) return reply;
  const parsed = errorResponseSchema.safeParse(json(reply.body));
  if (
    writing &&
    reply.status >= 500 &&
    (!parsed.success || parsed.data.error.code === 'INTERNAL_ERROR')
  ) {
    throw unknownOutcome();
  }
  if (!parsed.success) {
    throw new CliError(EXIT.internal, 'INTERNAL', `The server answered ${reply.status}.`);
  }
  throw serverError(reply.status, parsed.data.error.code, parsed.data.error.message);
}

function context({ command, args, values }: Parsed, io: Io): Context {
  const port = portOf(values);
  const apply = command.write === true && values.apply === true;
  let checked: Promise<void> | null = null;
  const ready = () => (checked ??= checkServer(port, values.dev === true));

  return {
    args,
    values,
    apply,
    async stdin() {
      const text = await io.readStdin();
      if (text === null) throw usage('This command reads from standard input; pipe it in.');
      return text;
    },
    async api<S extends z.ZodType>(call: Call, schema: S): Promise<z.output<S>> {
      await ready();
      const writing = (apply || call.acts === true) && call.method === 'POST';
      const timeout = call.path.endsWith('/backup') ? BACKUP_TIMEOUT_MS : TIMEOUT_MS;
      const reply = await request(port, call, writing, timeout);
      const parsed = schema.safeParse(json(reply.body));
      if (parsed.success) return parsed.data;
      if (writing) throw unknownOutcome();
      throw new CliError(EXIT.internal, 'INTERNAL', 'The server answer could not be read.');
    },
    async download(path) {
      await ready();
      const reply = await request(port, { method: 'GET', path }, false, TIMEOUT_MS);
      const name = /filename\*=UTF-8''([^;]+)/.exec(reply.headers['content-disposition'] ?? '');
      return { fileName: name ? decodeURIComponent(name[1]!) : 'export', content: reply.body };
    },
  };
}

/** Runs one command and returns its exit code. */
export async function run(argv: readonly string[], io: Io): Promise<number> {
  const asJson = argv.includes('--json');
  try {
    const parsed = parse(argv);
    if (parsed === 'help') {
      io.out(HELP);
      return EXIT.ok;
    }
    const result = await parsed.command.run(context(parsed, io));
    if (asJson) io.out(`${JSON.stringify({ version: 1, ok: true, data: result.data })}\n`);
    else io.out(result.exact ? result.text : `${printable(result.text)}\n`);
    return EXIT.ok;
  } catch (error) {
    const failure =
      error instanceof CliError
        ? error
        : new CliError(
            EXIT.internal,
            'INTERNAL',
            error instanceof Error ? error.message : String(error),
          );
    const { code, message } = failure;
    if (asJson) io.out(`${JSON.stringify({ version: 1, ok: false, error: { code, message } })}\n`);
    io.err(`${printable(message)}\n`);
    return failure.exit;
  }
}

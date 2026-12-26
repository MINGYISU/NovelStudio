import { z } from 'zod';
import {
  cliActionResponseSchema,
  cliBooksResponseSchema,
  cliCodexResponseSchema,
  cliEntryInputSchema,
  cliForeshadowsResponseSchema,
  cliMapsResponseSchema,
  cliPassageInputSchema,
  cliSearchResponseSchema,
  cliSectionResponseSchema,
  cliTreeResponseSchema,
  cliWindowsResponseSchema,
  cliWriteResponseSchema,
} from '../shared/schemas/cli.ts';
import { VIEWS, type View, type WindowAction } from '../shared/schemas/window-control.ts';
import type { Call } from './client.ts';
import { usage } from './errors.ts';
import * as output from './output.ts';

export const OPTIONS = {
  port: { type: 'string' },
  dev: { type: 'boolean' },
  json: { type: 'boolean' },
  help: { type: 'boolean' },
  'dry-run': { type: 'boolean' },
  apply: { type: 'boolean' },
  title: { type: 'string' },
  author: { type: 'string' },
  locale: { type: 'string' },
  kind: { type: 'string' },
  parent: { type: 'string' },
  root: { type: 'boolean' },
  index: { type: 'string' },
  unnumbered: { type: 'boolean' },
  'expect-title': { type: 'string' },
  'expect-tree': { type: 'string' },
  'expect-updated-at': { type: 'string' },
  confirm: { type: 'string' },
  rev: { type: 'string' },
  range: { type: 'string' },
  'case-sensitive': { type: 'boolean' },
  category: { type: 'string' },
  stdin: { type: 'boolean' },
  unresolved: { type: 'boolean' },
  format: { type: 'string' },
  lang: { type: 'string' },
  window: { type: 'string' },
} as const;

export type OptionName = keyof typeof OPTIONS;
export type Values = { [K in OptionName]?: string | boolean };

export interface Context {
  args: readonly string[];
  values: Values;
  /** True only for a write command given --apply. */
  apply: boolean;
  /** Standard input, or a usage error when nothing is piped in. */
  stdin(): Promise<string>;
  api<S extends z.ZodType>(call: Call, schema: S): Promise<z.output<S>>;
  download(path: string): Promise<{ fileName: string; content: string }>;
}

export interface Result {
  data: unknown;
  text: string;
  /** Print the text exactly, as file content. */
  exact?: boolean;
}

export interface Command {
  name: string;
  args: readonly string[];
  options: readonly OptionName[];
  synopsis: string;
  write?: boolean;
  run(context: Context): Promise<Result>;
}

const str = (values: Values, name: OptionName): string | undefined =>
  typeof values[name] === 'string' ? values[name] : undefined;

function required(values: Values, name: OptionName): string {
  const value = str(values, name);
  if (value === undefined) throw usage(`--${name} is required.`);
  return value;
}

function id(value: string, what: string): string {
  if (!z.uuid().safeParse(value).success) throw usage(`${what} must be an ID, not "${value}".`);
  return value;
}

function integer(value: string, name: string): number {
  if (!/^\d{1,9}$/.test(value)) throw usage(`${name} must be a whole number.`);
  return Number(value);
}

/** A precondition is shown by the preview and has to be given back to apply. */
function precondition(context: Context, name: OptionName): string | undefined {
  const value = str(context.values, name);
  if (context.apply && value === undefined) {
    throw usage(`--${name} is required with --apply. Run with --dry-run first to get it.`);
  }
  return value;
}

async function input<S extends z.ZodType>(context: Context, schema: S): Promise<z.output<S>> {
  let json: unknown;
  try {
    json = JSON.parse(await context.stdin());
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
    throw usage('Standard input is not valid JSON.');
  }
  const parsed = schema.safeParse(json);
  if (!parsed.success) throw usage(`Standard input: ${z.prettifyError(parsed.error)}`);
  return parsed.data;
}

async function read<S extends z.ZodType>(
  context: Context,
  path: string,
  schema: S,
  print: (data: z.output<S>) => string,
): Promise<Result> {
  const data = await context.api({ method: 'GET', path }, schema);
  return { data, text: print(data) };
}

async function write(
  context: Context,
  path: string,
  body: Record<string, unknown>,
  howToApply?: (data: Record<string, unknown>) => string,
): Promise<Result> {
  const data = await context.api(
    { method: 'POST', path, body: { ...body, apply: context.apply } },
    cliWriteResponseSchema,
  );
  const hint = data.applied || !howToApply ? '' : `\n${howToApply(data)}`;
  return { data, text: output.written(data) + hint };
}

function span(value: string): { start: number; end: number } {
  const range = /^(\d{1,9}):(\d{1,9})$/.exec(value);
  if (!range) throw usage('--range is <start>:<end>, as search reports it.');
  return { start: Number(range[1]), end: Number(range[2]) };
}

/** Asks one open window to show something; it answers only once it has. */
async function act(context: Context, action: WindowAction): Promise<Result> {
  const windowId = str(context.values, 'window');
  if (windowId !== undefined && !/^[0-9a-f-]{8,36}$/i.test(windowId)) {
    throw usage('--window is a window id from "windows list", or its first 8 characters.');
  }
  const data = await context.api(
    { method: 'POST', path: '/api/cli/windows/actions', body: { windowId, action }, acts: true },
    cliActionResponseSchema,
  );
  return { data, text: output.acted(data) };
}

const expectTree = z.object({ expect: z.object({ tree: z.string() }) });
const expectUpdatedAt = z.object({ expect: z.object({ updatedAt: z.string() }) });

const book = (context: Context) => id(context.args[0]!, 'The book');
const sectionId = (context: Context) => id(context.args[0]!, 'The section');

export const COMMANDS: readonly Command[] = [
  {
    name: 'books list',
    args: [],
    options: [],
    synopsis: 'books list',
    run: (c) => read(c, '/api/cli/books', cliBooksResponseSchema, output.books),
  },
  {
    name: 'books create',
    args: [],
    options: ['title', 'author', 'locale'],
    synopsis: 'books create --title <title> [--author <name>] [--locale <code>]',
    write: true,
    run: (c) =>
      write(c, '/api/cli/books', {
        title: required(c.values, 'title'),
        author: str(c.values, 'author'),
        locale: str(c.values, 'locale'),
      }),
  },
  {
    name: 'tree',
    args: ['bookId'],
    options: [],
    synopsis: 'tree <bookId>',
    run: (c) => read(c, `/api/cli/books/${book(c)}/tree`, cliTreeResponseSchema, output.tree),
  },
  {
    name: 'section read',
    args: ['sectionId'],
    options: [],
    synopsis: 'section read <sectionId>',
    run: (c) =>
      read(c, `/api/cli/sections/${sectionId(c)}`, cliSectionResponseSchema, output.section),
  },
  {
    name: 'section create',
    args: ['bookId'],
    options: ['kind', 'parent', 'index', 'title', 'unnumbered'],
    synopsis:
      'section create <bookId> --kind <kind> [--parent <id>] [--index <n>] [--title <t>] [--unnumbered]',
    write: true,
    run: (c) => {
      const parent = str(c.values, 'parent');
      const index = str(c.values, 'index');
      return write(c, `/api/cli/books/${book(c)}/sections`, {
        kind: required(c.values, 'kind'),
        parentId: parent === undefined ? null : id(parent, '--parent'),
        index: index === undefined ? undefined : integer(index, '--index'),
        title: str(c.values, 'title'),
        numbered: c.values.unnumbered ? false : undefined,
      });
    },
  },
  {
    name: 'section rename',
    args: ['sectionId'],
    options: ['title', 'expect-title'],
    synopsis: 'section rename <sectionId> --title <title> [--expect-title <current title>]',
    write: true,
    run: (c) =>
      write(
        c,
        `/api/cli/sections/${sectionId(c)}/rename`,
        { title: required(c.values, 'title'), expectTitle: precondition(c, 'expect-title') },
        () => 'To apply: use --apply and pass the current title (expect.title) as --expect-title.',
      ),
  },
  {
    name: 'section move',
    args: ['sectionId'],
    options: ['parent', 'root', 'index', 'expect-tree'],
    synopsis:
      'section move <sectionId> (--parent <id> | --root) --index <n> [--expect-tree <token>]',
    write: true,
    run: (c) => {
      const parent = str(c.values, 'parent');
      if ((parent === undefined) === (c.values.root !== true)) {
        throw usage('Give exactly one of --parent and --root.');
      }
      return write(
        c,
        `/api/cli/sections/${sectionId(c)}/move`,
        {
          parentId: parent === undefined ? null : id(parent, '--parent'),
          index: integer(required(c.values, 'index'), '--index'),
          expectTree: precondition(c, 'expect-tree'),
        },
        (data) => `To apply: --apply --expect-tree ${expectTree.parse(data).expect.tree}`,
      );
    },
  },
  {
    name: 'section edit',
    args: ['sectionId'],
    options: ['rev', 'range'],
    synopsis: 'section edit <sectionId> --rev <n> --range <start>:<end>   (JSON on stdin)',
    write: true,
    run: async (c) => {
      const range = span(required(c.values, 'range'));
      const path = `/api/cli/sections/${sectionId(c)}/edit`;
      const rev = integer(required(c.values, 'rev'), '--rev');
      const { expect, replacement } = await input(c, cliPassageInputSchema);
      return write(c, path, {
        rev,
        ...range,
        expect,
        replacement,
      });
    },
  },
  {
    name: 'section trash',
    args: ['sectionId'],
    options: ['expect-tree', 'confirm'],
    synopsis: 'section trash <sectionId> [--expect-tree <token>] [--confirm <sectionId>]',
    write: true,
    run: (c) => {
      const section = sectionId(c);
      return write(
        c,
        `/api/cli/sections/${section}/trash`,
        { expectTree: precondition(c, 'expect-tree'), confirm: precondition(c, 'confirm') },
        (data) =>
          `To apply: --apply --expect-tree ${expectTree.parse(data).expect.tree} --confirm ${section}`,
      );
    },
  },
  {
    name: 'search',
    args: ['bookId', 'query'],
    options: ['case-sensitive'],
    synopsis: 'search <bookId> <query | -> [--case-sensitive]   (- reads the query from stdin)',
    run: async (c) => {
      const path = `/api/cli/books/${book(c)}/search`;
      const given = c.args[1]!;
      const query = given === '-' ? (await c.stdin()).replace(/\r?\n$/, '') : given;
      const body = { query, caseSensitive: c.values['case-sensitive'] === true };
      const data = await c.api({ method: 'POST', path, body }, cliSearchResponseSchema);
      return { data, text: output.search(data) };
    },
  },
  {
    name: 'codex list',
    args: ['bookId'],
    options: [],
    synopsis: 'codex list <bookId>',
    run: (c) => read(c, `/api/cli/books/${book(c)}/codex`, cliCodexResponseSchema, output.codex),
  },
  {
    name: 'codex create',
    args: ['bookId'],
    options: ['category', 'title', 'stdin'],
    synopsis: 'codex create <bookId> --category <id> --title <t> [--stdin]',
    write: true,
    run: async (c) => {
      const path = `/api/cli/books/${book(c)}/codex/entries`;
      const categoryId = id(required(c.values, 'category'), '--category');
      const title = required(c.values, 'title');
      const more = c.values.stdin ? await input(c, cliEntryInputSchema) : {};
      return write(c, path, { categoryId, title, ...more });
    },
  },
  {
    name: 'codex edit',
    args: ['entryId'],
    options: ['title', 'stdin', 'expect-updated-at'],
    synopsis: 'codex edit <entryId> [--title <t>] [--stdin] [--expect-updated-at <time>]',
    write: true,
    run: async (c) => {
      const path = `/api/cli/codex/${id(c.args[0]!, 'The entry')}/edit`;
      const title = str(c.values, 'title');
      if (title === undefined && !c.values.stdin) throw usage('Give --title, --stdin or both.');
      const expected = precondition(c, 'expect-updated-at');
      const more = c.values.stdin ? await input(c, cliEntryInputSchema) : {};
      return write(
        c,
        path,
        { title, ...more, expectUpdatedAt: expected },
        (data) =>
          `To apply: --apply --expect-updated-at ${expectUpdatedAt.parse(data).expect.updatedAt}`,
      );
    },
  },
  {
    name: 'maps list',
    args: ['bookId'],
    options: [],
    synopsis: 'maps list <bookId>',
    run: (c) => read(c, `/api/cli/books/${book(c)}/maps`, cliMapsResponseSchema, output.maps),
  },
  {
    name: 'foreshadow list',
    args: ['bookId'],
    options: ['unresolved'],
    synopsis: 'foreshadow list <bookId> [--unresolved]',
    run: (c) =>
      read(
        c,
        `/api/cli/books/${book(c)}/foreshadows?unresolved=${c.values.unresolved ? 1 : 0}`,
        cliForeshadowsResponseSchema,
        output.foreshadows,
      ),
  },
  {
    name: 'export',
    args: ['bookId'],
    options: ['format', 'lang'],
    synopsis: 'export <bookId> --format md|txt [--lang <code>]',
    run: async (c) => {
      const format = required(c.values, 'format');
      if (format !== 'md' && format !== 'txt') throw usage('--format is md or txt.');
      const lang = str(c.values, 'lang');
      const query = new URLSearchParams({ format, ...(lang === undefined ? {} : { lang }) });
      const data = await c.download(`/api/books/${book(c)}/export?${query}`);
      return { data, text: data.content, exact: true };
    },
  },
  {
    name: 'backup',
    args: ['bookId'],
    options: [],
    synopsis: 'backup <bookId>',
    write: true,
    run: (c) => write(c, `/api/cli/books/${book(c)}/backup`, {}),
  },
  {
    name: 'windows list',
    args: [],
    options: [],
    synopsis: 'windows list',
    run: (c) => read(c, '/api/cli/windows', cliWindowsResponseSchema, output.windows),
  },
  {
    name: 'open',
    args: ['bookId'],
    options: ['window'],
    synopsis: 'open <bookId> [--window <id>]',
    run: (c) => act(c, { type: 'open', bookId: book(c) }),
  },
  {
    name: 'navigate',
    args: ['sectionId'],
    options: ['window'],
    synopsis: 'navigate <sectionId> [--window <id>]',
    run: (c) => act(c, { type: 'navigate', sectionId: sectionId(c) }),
  },
  {
    name: 'highlight',
    args: ['sectionId'],
    options: ['rev', 'range', 'window'],
    synopsis: 'highlight <sectionId> --rev <n> --range <start>:<end> [--window <id>]',
    run: (c) =>
      act(c, {
        type: 'highlight',
        sectionId: sectionId(c),
        rev: integer(required(c.values, 'rev'), '--rev'),
        ...span(required(c.values, 'range')),
      }),
  },
  {
    name: 'view',
    args: ['view'],
    options: ['window'],
    synopsis: `view <${VIEWS.join(' | ')}> [--window <id>]`,
    run: (c) => {
      const view = c.args[0] as View;
      if (!VIEWS.includes(view)) throw usage(`The view is one of: ${VIEWS.join(', ')}.`);
      return act(c, { type: 'view', view });
    },
  },
  {
    name: 'focus',
    args: ['on|off'],
    options: ['window'],
    synopsis: 'focus <on | off> [--window <id>]',
    run: (c) => {
      const state = c.args[0];
      if (state !== 'on' && state !== 'off') throw usage('Give focus on or focus off.');
      return act(c, { type: 'focus', on: state === 'on' });
    },
  },
];

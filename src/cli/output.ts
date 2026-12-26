import type { z } from 'zod';
import type {
  cliActionResponseSchema,
  cliBooksResponseSchema,
  cliCodexResponseSchema,
  cliForeshadowsResponseSchema,
  cliMapsResponseSchema,
  cliSearchResponseSchema,
  cliSectionResponseSchema,
  cliTreeResponseSchema,
  cliWindowsResponseSchema,
} from '../shared/schemas/cli.ts';

/**
 * Book text could hold terminal control sequences; a person's screen never receives them. JSON
 * output is left exact, where they arrive escaped.
 */
export const printable = (text: string): string =>
  // eslint-disable-next-line no-control-regex -- removing control characters is the point
  text.replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g, '\uFFFD');

const lines = (...items: (string | false | undefined)[]): string =>
  items.filter((item): item is string => typeof item === 'string').join('\n');

const indented = (text: string, by: string): string =>
  text
    .split('\n')
    .map((line) => by + line)
    .join('\n');

export function books({ books }: z.output<typeof cliBooksResponseSchema>): string {
  if (books.length === 0) return 'No books.';
  return lines(...books.map((b) => `${b.id}  ${b.title}  ${b.author}  (${b.wordCount} words)`));
}

export function tree(data: z.output<typeof cliTreeResponseSchema>): string {
  return lines(
    `${data.title}  (tree ${data.treeToken})`,
    ...data.sections.map(
      (s) =>
        `${'  '.repeat(s.depth)}${s.index}. ${s.displayTitle}  [${s.kind}, ${s.status}, ${s.wordCount} words]  ${s.id}`,
    ),
  );
}

export function section(s: z.output<typeof cliSectionResponseSchema>): string {
  return lines(
    `${s.displayTitle}  [${s.kind}, ${s.status}, ${s.wordCount} words]`,
    `id ${s.id}  rev ${s.rev}`,
    s.synopsis !== '' && `synopsis: ${s.synopsis}`,
    '',
    s.text,
  );
}

export function search(data: z.output<typeof cliSearchResponseSchema>): string {
  const flat = (text: string) => text.replaceAll('\n', ' ');
  return lines(
    ...data.matches.map((m) =>
      lines(
        `${m.sectionId}  rev ${m.rev}  range ${m.start}:${m.end}  ${m.displayTitle}${m.editable ? '' : '  (cannot be reworded here)'}`,
        `    ${flat(m.before)}[${flat(m.match)}]${flat(m.after)}`,
      ),
    ),
    `${data.matches.length} ${data.matches.length === 1 ? 'match' : 'matches'}`,
    data.truncated && 'More matches exist. Use a longer query.',
    data.skipped > 0 && `${data.skipped} unreadable sections were skipped.`,
  );
}

export function codex(data: z.output<typeof cliCodexResponseSchema>): string {
  if (data.categories.length === 0) return 'No categories.';
  return lines(
    ...data.categories.map((c) =>
      lines(
        `${c.name}  (category ${c.id})`,
        `  fields: ${c.fields.map((f) => `${f.key} (${f.label})`).join(', ') || 'none'}`,
        ...data.entries
          .filter((e) => e.categoryId === c.id)
          .map((e) =>
            lines(
              `  ${e.title}  ${e.id}  updated ${e.updatedAt}`,
              e.summary !== '' && indented(e.summary, '    '),
              ...e.fields
                .filter((f) => f.value !== '')
                .map((f) => indented(`${f.key}: ${f.value}`, '    ')),
            ),
          ),
      ),
    ),
  );
}

export function maps({ maps }: z.output<typeof cliMapsResponseSchema>): string {
  if (maps.length === 0) return 'No story maps.';
  return lines(
    ...maps.map((m) =>
      lines(
        `${m.title}  [${m.template}, ${m.nodes.length} nodes, ${m.edges.length} links]  ${m.id}`,
        m.damaged && '  This map is damaged and could not be read.',
        ...m.nodes.map((n) =>
          lines(
            `  ${n.title}${n.storyTime === '' ? '' : `  (${n.storyTime})`}`,
            n.description !== '' && indented(n.description, '    '),
          ),
        ),
      ),
    ),
  );
}

export function foreshadows({ threads }: z.output<typeof cliForeshadowsResponseSchema>): string {
  if (threads.length === 0) return 'No foreshadowing threads.';
  return lines(
    ...threads.map((t) =>
      lines(
        `${t.title}  [${t.status}]  ${t.id}`,
        t.description !== '' && indented(t.description, '  '),
        t.notes !== '' && indented(`notes: ${t.notes}`, '  '),
        ...t.occurrences.map(
          (o) =>
            `  ${o.role}: ${o.displayTitle ?? 'no section'}${o.excerpt === '' ? '' : `  “${o.excerpt}”`}${o.note === '' ? '' : `  (${o.note})`}`,
        ),
        ...t.warnings.map((w) => `  warning: ${w}`),
      ),
    ),
  );
}

export function written(data: { applied: boolean } & Record<string, unknown>): string {
  const { applied, ...rest } = data;
  return lines(
    applied ? 'Done.' : 'Preview. Nothing was changed.',
    ...Object.entries(rest).map(
      ([key, value]) => `  ${key}: ${typeof value === 'string' ? value : JSON.stringify(value)}`,
    ),
  );
}

export function windows(data: z.output<typeof cliWindowsResponseSchema>): string {
  const counted = (n: number, what: string) =>
    n > 0 && `${n} more open ${n === 1 ? 'window' : 'windows'} ${what}.`;
  return lines(
    data.windows.length === 0 && 'No window has command control on.',
    ...data.windows.map((w) =>
      lines(
        `${w.windowId}  ${w.page}${w.focused ? '  (in front)' : w.visible ? '' : '  (in the background)'}`,
        w.bookTitle !== null &&
          `    ${w.bookTitle}${w.sectionTitle === null ? '' : ` / ${w.sectionTitle}`}${w.focusMode ? '  [focus mode]' : ''}`,
      ),
    ),
    counted(data.notEnabled, 'with command control off'),
    counted(data.silent, 'did not answer'),
  );
}

export function acted(data: z.output<typeof cliActionResponseSchema>): string {
  return data.visible ? 'Done.' : 'Done. That window is in the background.';
}

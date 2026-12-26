import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { LISTEN_HOST } from '../server/app.ts';
import { Harness } from '../server/test-support.ts';
import { run } from './run.ts';

async function freePort(): Promise<number> {
  const probe = http.createServer();
  await new Promise<void>((resolve) => probe.listen(0, LISTEN_HOST, resolve));
  const { port } = probe.address() as AddressInfo;
  await new Promise((resolve) => probe.close(resolve));
  return port;
}

async function cli(argv: string[], stdin: string | null = null) {
  let out = '';
  let err = '';
  const code = await run(argv, {
    out: (text) => (out += text),
    err: (text) => (err += text),
    readStdin: () => Promise.resolve(stdin),
  });
  return { code, out, err };
}

const ID = '00000000-0000-4000-8000-000000000000';

describe('the command line against a running server (CLI-01..04, CLI-06)', () => {
  let h: Harness;
  let port: number;

  beforeEach(async () => {
    port = await freePort();
    h = await new Harness({ port }).start();
    await h.app.listen({ host: LISTEN_HOST, port });
  });
  afterEach(() => h.cleanup());

  /** Runs one command with --json and returns its data. */
  async function data<T>(argv: string[], stdin: string | null = null): Promise<T> {
    const result = await cli([...argv, '--dev', '--port', String(port), '--json'], stdin);
    expect(result.code, result.err).toBe(0);
    expect(result.out.trimEnd().split('\n')).toHaveLength(1);
    const envelope = JSON.parse(result.out) as { version: number; ok: boolean; data: T };
    expect(envelope).toMatchObject({ version: 1, ok: true });
    return envelope.data;
  }
  const at = (argv: string[], stdin: string | null = null) =>
    cli([...argv, '--dev', '--port', String(port)], stdin);

  it('works through a book from start to finish with no browser open', async () => {
    const preview = await data(['books', 'create', '--title', 'Lantern', '--dry-run']);
    expect(preview).toMatchObject({ applied: false, title: 'Lantern' });
    expect(await data(['books', 'list'])).toEqual({ books: [] });

    const { bookId } = await data<{ bookId: string }>([
      'books',
      'create',
      '--title',
      'Lantern',
      '--apply',
    ]);
    const { sectionId } = await data<{ sectionId: string }>([
      'section',
      'create',
      bookId,
      '--kind',
      'chapter',
      '--title',
      'One',
      '--apply',
    ]);
    // Prose is added in the app; here it arrives the same way the editor sends it.
    const saved = await fetch(`http://${LISTEN_HOST}:${port}/api/nodes/${sectionId}/content`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        rev: 0,
        content: {
          type: 'doc',
          content: [{ type: 'paragraph', content: [{ type: 'text', text: 'A red lamp.' }] }],
        },
      }),
    });
    expect(saved.status).toBe(200);

    const { matches } = await data<{ matches: { rev: number; start: number; end: number }[] }>(
      ['search', bookId, '-'],
      'red\n',
    );
    const [match] = matches;
    const edit = [
      'section',
      'edit',
      sectionId,
      '--rev',
      String(match!.rev),
      '--range',
      `${match!.start}:${match!.end}`,
    ];
    const words = JSON.stringify({ expect: 'red', replacement: 'green' });
    expect(await data([...edit, '--dry-run'], words)).toMatchObject({ after: 'A green lamp.' });
    expect(await data([...edit, '--apply'], words)).toMatchObject({ applied: true, rev: 2 });
    expect((await at(['section', 'read', sectionId])).out).toContain('A green lamp.');

    const stale = await at([...edit, '--apply'], words);
    expect(stale.code).toBe(4);
    expect(stale.err).toContain('changed elsewhere');

    const rename = ['section', 'rename', sectionId, '--title', 'First'];
    expect((await at([...rename, '--dry-run'])).out).toContain('Preview. Nothing was changed.');
    expect((await at([...rename, '--apply'])).code).toBe(2);
    expect((await at([...rename, '--expect-title', 'Two', '--apply'])).code).toBe(4);
    await data([...rename, '--expect-title', 'One', '--apply']);

    const trash = ['section', 'trash', sectionId];
    const { expect: expected } = await data<{ expect: { tree: string } }>([...trash, '--dry-run']);
    const unconfirmed = await at([...trash, '--expect-tree', expected.tree, '--apply']);
    expect(unconfirmed.code).toBe(2);
    expect(unconfirmed.err).toContain('--confirm is required');

    const exported = await at(['export', bookId, '--format', 'md']);
    expect(exported.out).toContain('A green lamp.');
    expect(await data(['export', bookId, '--format', 'txt'])).toMatchObject({
      fileName: 'Lantern.txt',
    });

    expect((await at(['maps', 'list', bookId])).out).toBe('No story maps.\n');
    expect((await at(['foreshadow', 'list', bookId, '--unresolved'])).code).toBe(0);
    expect((await at(['tree', bookId])).out).toContain('First');
    expect((await at(['backup', bookId, '--apply'])).code).toBe(5);
    expect((await at(['tree', ID])).code).toBe(5);
  });

  it('names the windows and what each shows, for a person to choose from', async () => {
    expect((await at(['windows', 'list'])).out).toContain('No window has command control on.');
    const windowId = '11111111-1111-4111-8111-111111111111';
    let connectionId = '';
    h.app.windowHub!.connect({
      send: (message) => {
        if (message.type === 'hello') connectionId = message.connectionId;
        if (message.type !== 'roll') return;
        const shown = { page: 'library', bookId: null, sectionId: null } as const;
        const seen = { focusMode: false, visible: false, focused: false };
        h.app.windowHub!.rolled({
          requestId: message.requestId,
          connectionId,
          windows: [
            { windowId, control: true, ...shown, ...seen },
            { windowId: '22222222-2222-4222-8222-222222222222', control: false },
          ],
          silent: 0,
        });
      },
    });
    const listed = (await at(['windows', 'list'])).out;
    expect(listed).toContain(`${windowId}  library  (in the background)`);
    expect(listed).toContain('1 more open window with command control off.');
  });

  it('creates and edits a codex entry from values on standard input', async () => {
    const book = await fetch(`http://${LISTEN_HOST}:${port}/api/books`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'Codex' }),
    });
    const { id: bookId } = (await book.json()) as { id: string };
    await fetch(`http://${LISTEN_HOST}:${port}/api/books/${bookId}/codex/seed`, { method: 'POST' });
    const { categories } = await data<{
      categories: { id: string; fields: { key: string }[] }[];
    }>(['codex', 'list', bookId]);
    const category = categories.find((c) => c.fields.length > 0)!;
    const key = category.fields[0]!.key;
    const create = ['codex', 'create', bookId, '--category', category.id, '--title', 'Mira'];
    const { entryId } = await data<{ entryId: string }>(
      [...create, '--stdin', '--apply'],
      JSON.stringify({ summary: 'A gardener.', fields: { [key]: 'green' } }),
    );
    const edit = ['codex', 'edit', entryId, '--stdin'];
    const change = JSON.stringify({ fields: { [key]: 'blue' } });
    const { expect: expected } = await data<{ expect: { updatedAt: string } }>(
      [...edit, '--dry-run'],
      change,
    );
    expect(
      await data([...edit, '--expect-updated-at', expected.updatedAt, '--apply'], change),
    ).toMatchObject({ changes: [{ field: `fields.${key}`, from: 'green', to: 'blue' }] });
    expect((await at(['codex', 'list', bookId])).out).toContain(`${key}: blue`);
    const unknown = await at([...edit, '--dry-run'], JSON.stringify({ fields: { nope: 'x' } }));
    expect(unknown.code).toBe(2);
    expect((await at([...edit, '--dry-run'], '{"surprise":1}')).code).toBe(2);
    expect((await at([...edit, '--dry-run'], 'not json')).code).toBe(2);
    expect((await at([...edit, '--dry-run'], null)).code).toBe(2);
  });

  it('keeps terminal control sequences out of what a person sees', async () => {
    const title = 'A\u001b[31mred';
    await data(['books', 'create', '--title', title, '--apply']);
    const shown = await at(['books', 'list']);
    expect(shown.out).not.toContain('\u001b');
    expect(await data(['books', 'list'])).toMatchObject({ books: [{ title }] });
  });

  it('refuses a server in the other mode', async () => {
    const result = await cli(['books', 'list', '--port', String(port)]);
    expect(result.code).toBe(3);
    expect(result.err).toContain('development mode');
  });
});

describe('what the command line rejects before talking to a server', () => {
  it.each([
    [['nonsense']],
    [['books', 'create', '--title', 'x']],
    [['books', 'create', '--title', 'x', '--dry-run', '--apply']],
    [['books', 'list', '--apply']],
    [['books', 'list', '--colour']],
    [['tree']],
    [['tree', '../../api/books']],
    [['section', 'move', ID, '--index', '0', '--dry-run']],
    [['section', 'edit', ID, '--rev', '1', '--range', '1-2', '--dry-run']],
    [['export', ID, '--format', 'pdf']],
    [['books', 'list', '--port', '70000']],
    [['open', 'not-an-id']],
    [['view', 'settings']],
    [['focus', 'maybe']],
    [['focus', 'on', '--window', 'abc']],
    [['highlight', ID, '--range', '0:1']],
    [['navigate', ID, '--apply']],
  ])('%j is wrong usage', async (argv) => {
    const result = await cli([...argv, '--json']);
    expect(result.code, result.out).toBe(2);
    expect(JSON.parse(result.out)).toMatchObject({ ok: false, error: { code: 'USAGE' } });
  });

  it('prints help', async () => {
    const result = await cli(['--help']);
    expect(result).toMatchObject({ code: 0, err: '' });
    expect(result.out).toContain('section trash');
  });

  it('says so when nothing is listening', async () => {
    const result = await cli(['books', 'list', '--port', String(await freePort())]);
    expect(result.code).toBe(3);
  });
});

describe('a server that misbehaves', () => {
  let server: http.Server;
  let port: number;
  let requests: string[];
  let respond: (request: http.IncomingMessage, response: http.ServerResponse) => void;

  beforeEach(async () => {
    requests = [];
    server = http.createServer((request, response) => {
      requests.push(`${request.method} ${request.url}`);
      if (request.url !== '/api/health') return respond(request, response);
      response.end(
        JSON.stringify({ status: 'ok', app: 'novelstudio', mode: 'production', schemaVersion: 1 }),
      );
    });
    await new Promise<void>((resolve) => server.listen(0, LISTEN_HOST, resolve));
    port = (server.address() as AddressInfo).port;
  });
  afterEach(async () => {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  });

  const create = (mode: '--apply' | '--dry-run') =>
    cli(['books', 'create', '--title', 'x', mode, '--port', String(port)]);

  it('does not know whether a window acted when the answer is lost (CLI-06)', async () => {
    respond = (request) => request.socket.destroy();
    const result = await cli(['open', ID, '--port', String(port)]);
    expect(result.code).toBe(6);
    expect(requests).toEqual(['GET /api/health', 'POST /api/cli/windows/actions']);
  });

  it('reports an unknown outcome when a write gets no answer, and does not send it twice', async () => {
    respond = (request) => request.socket.destroy();
    const result = await create('--apply');
    expect(result.code).toBe(6);
    expect(result.err).toContain('may or may not have been applied');
    expect(requests).toEqual(['GET /api/health', 'POST /api/cli/books']);
    expect((await create('--dry-run')).code).toBe(3);
  });

  it('does the same for an internal error or an unreadable answer to a write', async () => {
    respond = (_request, response) => response.writeHead(500).end('{}');
    expect((await create('--apply')).code).toBe(6);
    respond = (_request, response) => response.end('<html>');
    expect((await create('--apply')).code).toBe(6);
  });

  it('does not follow a redirect', async () => {
    respond = (_request, response) => response.writeHead(307, { Location: '/elsewhere' }).end();
    expect((await create('--apply')).code).toBe(1);
    expect(requests).not.toContain('POST /elsewhere');
  });
});

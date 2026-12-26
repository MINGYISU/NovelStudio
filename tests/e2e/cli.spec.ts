import { spawn } from 'node:child_process';
import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { editorOf, openSection, rows, savedText, seedBook, seedText } from './helpers.ts';

// The command line against the suite's own server, while browser windows are open (CLI-07).
const SERVER = ['--dev', '--port', '4419', '--json'];

interface Outcome {
  code: number | null;
  data: Record<string, unknown>;
  error: string | undefined;
}

/** Runs the real command; asynchronous, so the pages can answer while it waits. */
function cli(args: string[], stdin = ''): Promise<Outcome> {
  return new Promise((resolve, reject) => {
    const child = spawn(
      process.execPath,
      ['--import', 'tsx', 'src/cli/index.ts', ...args, ...SERVER],
      { timeout: 20_000 },
    );
    let out = '';
    child.stdout.on('data', (chunk) => (out += chunk));
    child.on('error', reject);
    child.on('close', (code) => {
      const envelope = JSON.parse(out) as { data?: object; error?: { code: string } };
      resolve({ code, data: { ...envelope.data }, error: envelope.error?.code });
    });
    child.stdin.end(stdin);
  });
}

async function reword(sectionId: string, from: string, to: string): Promise<Outcome> {
  const section = (await cli(['section', 'read', sectionId])).data as {
    rev: number;
    text: string;
  };
  const start = section.text.indexOf(from);
  return cli(
    [
      'section',
      'edit',
      sectionId,
      '--rev',
      String(section.rev),
      '--range',
      `${start}:${start + from.length}`,
      '--apply',
    ],
    JSON.stringify({ expect: from, replacement: to }),
  );
}

async function seed(request: APIRequestContext, title: string) {
  const book = await seedBook(request, title, async (add) => {
    await add('one', 'chapter', null, 'Lamp');
    await add('two', 'chapter', null, 'Well');
  });
  await seedText(request, book.nodes.one!.id, 'A red lamp.');
  await seedText(request, book.nodes.two!.id, 'A deep well.');
  return { bookId: book.id, one: book.nodes.one!.id, two: book.nodes.two!.id };
}

async function typeAtEnd(page: Page, text: string): Promise<void> {
  await editorOf(page).click();
  await page.keyboard.press('End');
  await page.keyboard.type(text);
}

const synopsis = (page: Page) => page.getByRole('textbox', { name: 'Synopsis' });

test.describe('the command line with windows open', () => {
  test('a change appears in every clean window, which can then go on writing', async ({
    page,
    context,
    request,
  }) => {
    const book = await seed(request, 'E2E cli refresh');
    await openSection(page, book.bookId, book.one);
    const second = await context.newPage();
    await openSection(second, book.bookId, book.one);

    expect(await reword(book.one, 'red', 'green')).toMatchObject({ code: 0 });
    for (const window of [page, second]) {
      await expect(editorOf(window)).toHaveText('A green lamp.');
    }

    const renamed = await cli([
      'section',
      'rename',
      book.one,
      '--title',
      'Lantern',
      '--expect-title',
      'Lamp',
      '--apply',
    ]);
    expect(renamed.code).toBe(0);
    for (const window of [page, second]) {
      await expect(rows(window).filter({ hasText: 'Lantern' })).toBeVisible();
    }

    await typeAtEnd(second, ' It shone.');
    await expect.poll(() => savedText(request, book.one)).toBe('A green lamp. It shone.');
    await expect(second.getByRole('button', { name: 'Reload' })).toHaveCount(0);
  });

  test('a change that could not be saved in another window stops it, and stays', async ({
    page,
    context,
    request,
  }) => {
    const book = await seed(request, 'E2E cli busy');
    await openSection(page, book.bookId, book.two);
    const second = await context.newPage();
    await openSection(second, book.bookId, book.one);
    await second.route('**/api/nodes/*/content', (route) => route.abort());
    await typeAtEnd(second, ' Unsaved.');

    const refused = await reword(book.one, 'red', 'green');
    expect(refused).toMatchObject({ code: 4, error: 'EDITOR_BUSY' });
    await expect(editorOf(second)).toHaveText('A red lamp. Unsaved.');
    await expect(editorOf(second)).toHaveAttribute('contenteditable', 'true');
    expect(await savedText(request, book.one)).toBe('A red lamp.');

    // A section nobody is in the middle of can still be changed.
    expect(await reword(book.two, 'deep', 'dry')).toMatchObject({ code: 0 });
    await expect(editorOf(page)).toHaveText('A dry well.');

    await second.unroute('**/api/nodes/*/content');
    await typeAtEnd(second, ' Saved now.');
    await expect.poll(() => savedText(request, book.one)).toContain('Saved now.');
  });

  test('a half-typed synopsis stops a rename of that section', async ({ page, request }) => {
    const book = await seed(request, 'E2E cli synopsis');
    await openSection(page, book.bookId, book.one);
    await synopsis(page).fill('Half a thought');
    const rename = ['section', 'rename', book.one, '--title', 'New', '--expect-title', 'Lamp'];

    expect(await cli([...rename, '--apply'])).toMatchObject({ code: 4, error: 'EDITOR_BUSY' });
    await expect(synopsis(page)).toHaveValue('Half a thought');

    const saved = page.waitForResponse((r) => r.request().method() === 'PATCH' && r.ok());
    await synopsis(page).blur();
    await saved;
    expect(await cli([...rename, '--apply'])).toMatchObject({ code: 0 });
    await expect(synopsis(page)).toHaveValue('Half a thought');
    await expect(page.getByRole('textbox', { name: 'Title' })).toHaveValue('New');
  });

  test('codex entries are refreshed when clean and left alone when not saved', async ({
    page,
    request,
  }) => {
    const book = await seed(request, 'E2E cli codex');
    const res = await request.post(`/api/books/${book.bookId}/codex/seed`);
    const { categories } = (await res.json()) as { categories: { id: string }[] };
    const created = await cli([
      'codex',
      'create',
      book.bookId,
      '--category',
      categories[0]!.id,
      '--title',
      'Mira',
      '--apply',
    ]);
    const entryId = created.data.entryId as string;
    await page.goto(`/book/${book.bookId}/codex/${entryId}`);
    const summary = page.getByRole('textbox', { name: 'Summary' });
    await expect(summary).toHaveValue('');

    const edit = async (value: string) => {
      const preview = await cli(
        ['codex', 'edit', entryId, '--stdin', '--dry-run'],
        JSON.stringify({ summary: value }),
      );
      const { updatedAt } = preview.data.expect as { updatedAt: string };
      return cli(
        ['codex', 'edit', entryId, '--stdin', '--expect-updated-at', updatedAt, '--apply'],
        JSON.stringify({ summary: value }),
      );
    };

    expect(await edit('A gardener.')).toMatchObject({ code: 0 });
    await expect(summary).toHaveValue('A gardener.');

    await page.route('**/api/codex/entries/*', (route) => route.abort());
    await summary.fill('My own words.');
    await expect(page.getByTestId('entry-status')).toHaveText('Not saved');
    expect(await edit('A thief.')).toMatchObject({ code: 4, error: 'EDITOR_BUSY' });
    await expect(summary).toHaveValue('My own words.');
  });

  test('trashing the open section closes it without losing anything', async ({ page, request }) => {
    const book = await seed(request, 'E2E cli trash');
    await openSection(page, book.bookId, book.one);
    const preview = await cli(['section', 'trash', book.one, '--dry-run']);
    const { tree } = preview.data.expect as { tree: string };
    const trashed = await cli([
      'section',
      'trash',
      book.one,
      '--expect-tree',
      tree,
      '--confirm',
      book.one,
      '--apply',
    ]);
    expect(trashed.code).toBe(0);
    await expect(rows(page).filter({ hasText: 'Lamp' })).toHaveCount(0);
    await expect(editorOf(page)).toHaveCount(0);
    expect(await savedText(request, book.one)).toBe('A red lamp.');
  });
});

const toggleOf = (page: Page) =>
  page.getByRole('button', { name: 'Let commands control this window' });

/** Switches command control on and returns the id the window shows. */
async function allow(page: Page): Promise<string> {
  await toggleOf(page).click();
  await expect(toggleOf(page)).toHaveAttribute('aria-pressed', 'true');
  return (await toggleOf(page).innerText()).trim();
}

const highlighted = (page: Page) => page.locator('.cli-highlight');

interface Match {
  sectionId: string;
  rev: number;
  start: number;
  end: number;
}

async function find(bookId: string, query: string): Promise<Match[]> {
  return (await cli(['search', bookId, query])).data.matches as Match[];
}

const highlight = (match: Match, window: string) =>
  cli([
    'highlight',
    match.sectionId,
    '--rev',
    String(match.rev),
    '--range',
    `${match.start}:${match.end}`,
    '--window',
    window,
  ]);

test.describe('the command line showing things in a window', () => {
  test('reveals the chosen occurrence in the chosen window only', async ({
    page,
    context,
    request,
  }) => {
    const book = await seed(request, 'E2E cli highlight');
    await request.put(`/api/nodes/${book.two}/content`, {
      data: {
        rev: 1,
        content: {
          type: 'doc',
          content: ['第一盏灯 🏮 在这里。', '第二盏灯 🏮 也在。'].map((text) => ({
            type: 'paragraph',
            content: [{ type: 'text', text }],
          })),
        },
      },
    });
    await openSection(page, book.bookId, book.one);
    const second = await context.newPage();
    await openSection(second, book.bookId, book.one);
    const [first, target] = [await allow(page), await allow(second)];

    const listed = await cli(['windows', 'list']);
    expect(listed.data).toMatchObject({ notEnabled: 0, silent: 0 });
    expect(
      (listed.data.windows as { windowId: string }[]).map((w) => w.windowId.slice(0, 8)).sort(),
    ).toEqual([first, target].sort());
    expect(await cli(['view', 'codex'])).toMatchObject({ code: 5, error: 'AMBIGUOUS_WINDOW' });

    const matches = await find(book.bookId, '灯 🏮');
    expect(matches).toHaveLength(2);
    expect(await highlight(matches[1]!, target)).toMatchObject({ code: 0 });
    await expect(highlighted(second)).toHaveText('灯 🏮');
    await expect(highlighted(second)).toBeInViewport();
    await expect(
      second.locator('[data-testid="editor"] p').nth(1).locator('.cli-highlight'),
    ).toHaveCount(1);
    // The other window stayed where it was.
    await expect(page).toHaveURL(new RegExp(`${book.one}$`));
    await expect(highlighted(page)).toHaveCount(0);

    // Looking is not editing: same text, same revision, and typing clears the mark.
    expect((await find(book.bookId, '灯 🏮'))[1]).toEqual(matches[1]);
    await typeAtEnd(second, '好');
    await expect(highlighted(second)).toHaveCount(0);
  });

  test('moves a window from the library through a book, only while control is on', async ({
    page,
    request,
  }) => {
    const book = await seed(request, 'E2E cli travel');
    await page.goto('/');
    expect(await cli(['open', book.bookId])).toMatchObject({ code: 5, error: 'NO_WINDOW' });
    await allow(page);

    expect(await cli(['view', 'codex'])).toMatchObject({ code: 5, error: 'WINDOW_CANNOT_SHOW' });
    expect(await cli(['open', book.bookId])).toMatchObject({ code: 0 });
    await expect(rows(page).first()).toBeVisible();
    expect(await cli(['navigate', book.two])).toMatchObject({ code: 0 });
    await expect(editorOf(page)).toHaveText('A deep well.');

    expect(await cli(['focus', 'on'])).toMatchObject({ code: 0 });
    await expect(rows(page)).toHaveCount(0);
    expect(await cli(['focus', 'off'])).toMatchObject({ code: 0 });
    await expect(rows(page).first()).toBeVisible();

    for (const view of ['maps', 'foreshadow', 'codex'] as const) {
      expect(await cli(['view', view])).toMatchObject({ code: 0 });
      await expect(page).toHaveURL(new RegExp(`/${view}`));
    }
    expect(await cli(['focus', 'on'])).toMatchObject({ code: 5, error: 'WINDOW_CANNOT_SHOW' });
    expect(await cli(['view', 'manuscript'])).toMatchObject({ code: 0 });

    await toggleOf(page).click();
    expect(await cli(['navigate', book.one])).toMatchObject({ code: 5, error: 'NO_WINDOW' });
    await allow(page);
    await page.reload();
    await expect(toggleOf(page)).toHaveAttribute('aria-pressed', 'false');
  });

  test('leaves a window alone while it has something to lose', async ({ page, request }) => {
    const book = await seed(request, 'E2E cli guarded window');
    await openSection(page, book.bookId, book.one);
    await allow(page);
    const busy = { code: 4, error: 'WINDOW_BUSY' };

    await page.route('**/api/nodes/*/content', (route) => route.abort());
    await typeAtEnd(page, ' Unsaved.');
    expect(await cli(['navigate', book.two])).toMatchObject(busy);
    await expect(editorOf(page)).toHaveText('A red lamp. Unsaved.');
    await page.unroute('**/api/nodes/*/content');
    // Once it can be saved, moving on saves it first.
    expect(await cli(['navigate', book.two])).toMatchObject({ code: 0 });
    expect(await savedText(request, book.one)).toBe('A red lamp. Unsaved.');

    await editorOf(page).click();
    await page.evaluate(() => document.dispatchEvent(new CompositionEvent('compositionstart')));
    expect(await cli(['view', 'codex'])).toMatchObject(busy);
    await page.evaluate(() => document.dispatchEvent(new CompositionEvent('compositionend')));

    await page.getByRole('button', { name: 'Structure' }).click();
    expect(await cli(['view', 'codex'])).toMatchObject(busy);
    await expect(page.getByRole('dialog')).toBeVisible();
    await page.keyboard.press('Escape');

    // Looking for something is nothing to lose.
    await page.keyboard.press('ControlOrMeta+f');
    await page.getByRole('textbox', { name: 'Find in this section' }).fill('well');
    expect(await cli(['view', 'codex'])).toMatchObject({ code: 0 });

    // A half-typed name would be lost.
    await page.getByRole('button', { name: 'Add category' }).click();
    await page.keyboard.type('Half a na');
    expect(await cli(['view', 'manuscript'])).toMatchObject(busy);
    await expect(page.getByRole('textbox', { name: 'New category name' })).toHaveValue('Half a na');
  });

  test('moves on from a codex field that has saved itself, still focused', async ({
    page,
    request,
  }) => {
    const book = await seed(request, 'E2E cli saved field');
    const res = await request.post(`/api/books/${book.bookId}/codex/seed`);
    const { categories } = (await res.json()) as { categories: { id: string }[] };
    const created = await cli([
      'codex',
      'create',
      book.bookId,
      '--category',
      categories[0]!.id,
      '--title',
      'Mira',
      '--apply',
    ]);
    await page.goto(`/book/${book.bookId}/codex/${created.data.entryId as string}`);
    await allow(page);
    const summary = page.getByRole('textbox', { name: 'Summary' });
    await summary.click();
    await page.keyboard.type('A gardener.');
    await expect(page.getByTestId('entry-status')).toHaveText('Saved');
    await expect(summary).toBeFocused();
    expect(await cli(['view', 'manuscript'])).toMatchObject({ code: 0 });
  });

  test('rejects an old match, and reads again what this window had not heard of', async ({
    page,
    request,
  }) => {
    const book = await seed(request, 'E2E cli stale');
    await openSection(page, book.bookId, book.one);
    const window = await allow(page);
    const [old] = await find(book.bookId, 'lamp');

    // Saved elsewhere, without this window being told.
    await request.put(`/api/nodes/${book.one}/content`, {
      data: {
        rev: 1,
        content: {
          type: 'doc',
          content: [{ type: 'paragraph', content: [{ type: 'text', text: 'One more lamp.' }] }],
        },
      },
    });
    expect(await highlight(old!, window)).toMatchObject({ code: 4, error: 'STALE_REVISION' });
    await expect(highlighted(page)).toHaveCount(0);

    const [fresh] = await find(book.bookId, 'lamp');
    expect(await highlight(fresh!, window)).toMatchObject({ code: 0 });
    await expect(editorOf(page)).toHaveText('One more lamp.');
    await expect(highlighted(page)).toHaveText('lamp');
    // It goes away by itself.
    await expect(highlighted(page)).toHaveCount(0, { timeout: 15_000 });
  });

  test('still reaches a window after the one holding the connection closed', async ({
    page,
    context,
    request,
  }) => {
    const book = await seed(request, 'E2E cli handover');
    await openSection(page, book.bookId, book.one);
    const second = await context.newPage();
    await openSection(second, book.bookId, book.one);
    await allow(second);
    await page.close();

    expect(await cli(['navigate', book.two])).toMatchObject({ code: 0 });
    await expect(editorOf(second)).toHaveText('A deep well.');
  });
});

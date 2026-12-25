import { expect, test, type Page } from '@playwright/test';
import { editorOf, openBook, row, rows, seedBook, serverOrder, visibleTitles } from './helpers.ts';

const titleField = (page: Page) =>
  page.getByRole('textbox', { name: 'Section title', exact: true });

/** The whole field is selected, or the caret is in an empty one. */
async function expectReadyToType(page: Page): Promise<void> {
  const field = titleField(page);
  await expect(field).toBeFocused();
  await expect(field).toBeInViewport();
  const selection = await field.evaluate((el: HTMLInputElement) => [
    el.selectionStart,
    el.selectionEnd,
    el.value.length,
  ]);
  expect(selection).toEqual([0, selection[2], selection[2]]);
}

/** Types into whatever has the focus, without clicking anything first. */
async function typeTitle(page: Page, title: string): Promise<void> {
  await expectReadyToType(page);
  await page.keyboard.type(title);
  await page.keyboard.press('Enter');
  await expect(titleField(page)).toHaveCount(0);
}

test.describe('quick add in the sidebar (TREE-12)', () => {
  test('Add after inserts the same kind right after the row, under the same parent', async ({
    page,
    request,
  }) => {
    const book = await seedBook(request, 'E2E add after', async (add) => {
      await add('p', 'part', null, 'Shore');
      await add('a', 'chapter', 'p', 'Ebb');
      await add('b', 'chapter', 'p', 'Flow');
    });
    await openBook(page, book.id);
    const first = row(page, 'Ebb');
    const add = first.getByRole('button', { name: 'Add chapter after' });
    await expect(add).toBeHidden();
    await first.hover();
    await expect(add).toBeVisible();
    await expect(add).toHaveAttribute('title', /Add chapter after \(/);
    await add.click();
    await typeTitle(page, 'Slack water');

    const expected = ['Shore', 'Shore > Ebb', 'Shore > Slack water', 'Shore > Flow'];
    await expect.poll(() => serverOrder(request, book.id)).toEqual(expected);
    await page.reload();
    await expect
      .poll(() => visibleTitles(page))
      .toEqual([
        'Part 1 — Shore',
        'Chapter 1 — Ebb',
        'Chapter 2 — Slack water',
        'Chapter 3 — Flow',
      ]);
  });

  test('Add inside opens a collapsed chapter and appends a scene; scenes offer only Add after', async ({
    page,
    request,
  }) => {
    const book = await seedBook(request, 'E2E add inside', async (add) => {
      await add('c', 'chapter', null, 'Harbour');
      await add('s', 'scene', 'c', 'Arrival');
    });
    await openBook(page, book.id);
    const chapter = row(page, 'Harbour');
    const collapse = chapter.getByRole('button', { name: 'Collapse' });
    if (await collapse.count()) await collapse.click();
    await expect(rows(page)).toHaveCount(1);

    await chapter.hover();
    await chapter.getByRole('button', { name: 'Add scene inside' }).click();
    await typeTitle(page, 'Departure');
    await expect(rows(page)).toHaveCount(3);
    await expect
      .poll(() => serverOrder(request, book.id))
      .toEqual(['Harbour', 'Harbour > Arrival', 'Harbour > Departure']);

    const scene = row(page, 'Departure');
    await scene.hover();
    await expect(scene.getByRole('button', { name: 'Add scene after' })).toBeVisible();
    await expect(scene.getByRole('button', { name: /inside/ })).toHaveCount(0);

    await page.reload();
    await expect(row(page, 'Departure')).toBeVisible();
  });

  test('the buttons stay inside the sidebar beside a long title', async ({ page, request }) => {
    const book = await seedBook(request, 'E2E long title', async (add) => {
      await add('c', 'chapter', null, 'A very long made-up chapter title that cannot fit at all');
    });
    await openBook(page, book.id);
    await rows(page).first().hover();
    const button = rows(page).first().getByRole('button', { name: 'Add scene inside' });
    const sidebar = await page.getByRole('complementary', { name: 'Manuscript' }).boundingBox();
    const box = await button.boundingBox();
    expect(box!.x + box!.width).toBeLessThanOrEqual(sidebar!.x + sidebar!.width);
  });

  test('the focused row shows the buttons, and the shortcuts add from the keyboard', async ({
    page,
    request,
  }) => {
    const book = await seedBook(request, 'E2E keyboard add', async (add) => {
      await add('a', 'chapter', null, 'North');
      await add('b', 'chapter', null, 'South');
    });
    await openBook(page, book.id);
    await row(page, 'North').click();
    await page.keyboard.press('ArrowDown');
    await page.mouse.move(900, 500);
    await expect(
      row(page, 'South').getByRole('button', { name: 'Add chapter after' }),
    ).toBeVisible();
    await expect(
      row(page, 'North').getByRole('button', { name: 'Add chapter after' }),
    ).toBeHidden();

    await page.keyboard.press('ControlOrMeta+Enter');
    await typeTitle(page, 'East');
    // The new row has the focus again, so the next shortcut acts on it.
    await page.keyboard.press('ControlOrMeta+Shift+Enter');
    await typeTitle(page, 'Dawn');
    await expect
      .poll(() => serverOrder(request, book.id))
      .toEqual(['North', 'South', 'East', 'East > Dawn']);
  });
});

test.describe('naming sections in the sidebar (TREE-13)', () => {
  test('every creation action opens the title, scrolling to the row if needed', async ({
    page,
    request,
  }) => {
    const book = await seedBook(request, 'E2E name new', async (add) => {
      for (let i = 1; i <= 30; i++) await add(`c${i}`, 'chapter', null, `Filler ${i}`);
    });
    await openBook(page, book.id);

    // At the root: the new row is far below the fold.
    await page.getByRole('button', { name: 'Add section' }).click();
    await page.getByRole('menuitem', { name: 'New chapter' }).click();
    await typeTitle(page, 'At the end');

    await row(page, 'At the end').click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'New chapter after' }).click();
    await typeTitle(page, 'Later still');

    await row(page, 'Later still').click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'New scene inside' }).click();
    await typeTitle(page, 'Inside it');

    await expect
      .poll(async () => (await serverOrder(request, book.id)).slice(30))
      .toEqual(['At the end', 'Later still', 'Later still > Inside it']);
    await page.reload();
    await expect(row(page, 'Inside it')).toBeVisible();
  });

  test('cancelling the title of a new section keeps the section with its default title', async ({
    page,
    request,
  }) => {
    const book = await seedBook(request, 'E2E cancel new', async (add) => {
      await add('c', 'chapter', null, 'Kept');
    });
    await openBook(page, book.id);
    await row(page, 'Kept').hover();
    await row(page, 'Kept').getByRole('button', { name: 'Add chapter after' }).click();
    await expectReadyToType(page);
    await expect(titleField(page)).toHaveValue('');
    await page.keyboard.type('Never mind');
    await page.keyboard.press('Escape');
    await expect(titleField(page)).toHaveCount(0);
    await expect.poll(() => visibleTitles(page)).toEqual(['Chapter 1 — Kept', 'Chapter 2']);
    await expect.poll(() => serverOrder(request, book.id)).toEqual(['Kept', '']);
  });

  test('double-click, F2 and Rename select the title; Escape cancels and composing is not Enter', async ({
    page,
    request,
  }) => {
    const book = await seedBook(request, 'E2E rename ways', async (add) => {
      await add('c', 'chapter', null, 'Original');
    });
    await openBook(page, book.id);
    const only = rows(page).first();

    await only.dblclick();
    await expectReadyToType(page);
    await page.keyboard.type('Thrown away');
    await page.keyboard.press('Escape');
    await expect(titleField(page)).toHaveCount(0);
    await expect(only).toContainText('Original');

    await only.click();
    await page.keyboard.press('F2');
    await expectReadyToType(page);
    await page.keyboard.press('Escape');

    await only.click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Rename' }).click();
    await expectReadyToType(page);
    await page.keyboard.type('重逢');
    // The Enter that confirms a character in an input method must not submit the title.
    await titleField(page).dispatchEvent('keydown', { key: 'Enter', isComposing: true });
    await expect(titleField(page)).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(titleField(page)).toHaveCount(0);
    await expect.poll(() => serverOrder(request, book.id)).toEqual(['重逢']);
    await page.reload();
    await expect(rows(page).first()).toContainText('重逢');
  });

  test('a title that cannot be saved is kept for another try', async ({ page, request }) => {
    const book = await seedBook(request, 'E2E rename failure', async (add) => {
      await add('a', 'chapter', null, 'Before');
      await add('b', 'chapter', null, 'Other');
    });
    await openBook(page, book.id);
    const nodeUrl = `**/api/nodes/${book.nodes.a!.id}`;
    let attempts = 0;
    await page.route(nodeUrl, (route) => {
      if (route.request().method() !== 'PATCH') return route.continue();
      attempts++;
      return route.fulfill({ status: 500, json: { error: { code: 'X', message: 'Nope.' } } });
    });

    await row(page, 'Before').dblclick();
    await page.keyboard.type('After');
    await page.keyboard.press('Enter');
    await expect(page.getByText(/The new title was not saved/)).toBeVisible();
    await expect(titleField(page)).toHaveValue('After');
    await expect(titleField(page)).toHaveAttribute('aria-invalid', 'true');
    // Leaving the field does not retry by itself, and the draft survives editing another row.
    await row(page, 'Other').dblclick();
    await expect(titleField(page)).toHaveValue('Other');
    await page.keyboard.press('Escape');
    expect(attempts).toBe(1);

    await rows(page).first().dblclick();
    await expect(titleField(page)).toHaveValue('After');
    await page.unroute(nodeUrl);
    await titleField(page).press('Enter');
    await expect(titleField(page)).toHaveCount(0);
    await expect.poll(() => serverOrder(request, book.id)).toEqual(['After', 'Other']);
  });

  test('saving by clicking into the text leaves the focus in the text', async ({
    page,
    request,
  }) => {
    const book = await seedBook(request, 'E2E click away', async (add) => {
      await add('c', 'chapter', null, 'Draft');
    });
    await openBook(page, book.id);
    await rows(page).first().dblclick();
    await expectReadyToType(page);
    await page.keyboard.type('Named');
    await editorOf(page).click();
    await expect(titleField(page)).toHaveCount(0);
    await expect.poll(() => serverOrder(request, book.id)).toEqual(['Named']);
    await page.keyboard.type('First line');
    await expect(editorOf(page)).toBeFocused();
    await expect(editorOf(page)).toContainText('First line');
  });
});

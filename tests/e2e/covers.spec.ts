import { expect, test, type Page } from '@playwright/test';
import { makePng } from './helpers.ts';

/** Library covers (LIB-03, LIB-04, LIB-05). */
async function startNewBook(page: Page, title: string) {
  await page.goto('/');
  await page.getByRole('button', { name: 'New' }).click();
  await page.getByRole('menuitem', { name: 'Create blank…' }).click();
  const dialog = page.getByRole('dialog', { name: 'New book' });
  await dialog.getByLabel('Title').fill(title);
  return dialog;
}

const card = (page: Page, title: string) =>
  page.getByRole('listitem').filter({ has: page.getByRole('heading', { name: title }) });

test('a built-in cover is chosen for a new book and changed later', async ({ page }) => {
  const title = 'E2E drawn cover';
  const dialog = await startNewBook(page, title);
  // One illustration is already picked, so a title is all that is needed.
  await expect(dialog.locator('input[name="cover-style"]:checked')).toHaveCount(1);
  await dialog.getByRole('radio', { name: 'Lighthouse' }).check();
  await dialog.getByRole('button', { name: 'Create' }).click();
  await expect(dialog).toHaveCount(0);

  const cover = card(page, title).locator('[data-cover]');
  await expect(cover).toHaveAttribute('data-cover', 'lighthouse');
  await page.reload();
  await expect(cover).toHaveAttribute('data-cover', 'lighthouse');

  await card(page, title)
    .getByRole('button', { name: `Menu for ${title}` })
    .click();
  await page.getByRole('menuitem', { name: 'Edit metadata' }).click();
  const edit = page.getByRole('dialog', { name: 'Edit book' });
  await edit.getByRole('radio', { name: 'Plum', exact: true }).check();
  await edit.getByRole('button', { name: 'Save' }).click();
  await expect(edit).toHaveCount(0);
  await expect(cover).toHaveAttribute('data-cover', 'plum');
});

test('a picture uploaded while creating becomes the cover, and a design can replace it', async ({
  page,
}) => {
  const title = 'E2E pictured cover';
  const dialog = await startNewBook(page, title);
  await dialog.getByLabel('Cover image file').setInputFiles({
    name: 'cover.png',
    mimeType: 'image/png',
    buffer: makePng(8, 12, [30, 90, 160]),
  });
  await expect(dialog.locator('input[name="cover-style"]:checked')).toHaveCount(0);
  await dialog.getByRole('button', { name: 'Create' }).click();
  await expect(dialog).toHaveCount(0);

  const picture = card(page, title).getByRole('img', { name: `Cover of ${title}` });
  await expect(picture).toHaveAttribute('src', /\/assets\//);

  await card(page, title)
    .getByRole('button', { name: `Menu for ${title}` })
    .click();
  await page.getByRole('menuitem', { name: 'Edit metadata' }).click();
  const edit = page.getByRole('dialog', { name: 'Edit book' });
  await edit.getByRole('radio', { name: 'Moonrise' }).check();
  await edit.getByRole('button', { name: 'Save' }).click();
  await expect(edit).toHaveCount(0);
  await expect(card(page, title).locator('[data-cover]')).toHaveAttribute('data-cover', 'moon');
});

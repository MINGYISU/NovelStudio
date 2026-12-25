import { expect, test, type Page } from '@playwright/test';
import { editorOf, openSection, seedBook, seedText } from './helpers.ts';

const bodyFont = (page: Page) =>
  page.locator('body').evaluate((el) => getComputedStyle(el).fontFamily);

test.describe('settings categories (WS-04)', () => {
  test('one panel at a time, by mouse and keyboard, keeping an unsaved backup form', async ({
    page,
  }) => {
    await page.goto('/settings');
    const tab = (name: string) => page.getByRole('tab', { name, exact: true });
    const language = tab('Language · 语言');
    const folder = page.getByRole('textbox', { name: 'Cold backup folder (absolute path)' });

    await expect(language).toHaveAttribute('aria-selected', 'true');
    await expect(page.getByRole('tabpanel')).toHaveCount(1);
    await expect(page.getByRole('radio', { name: 'English' })).toBeVisible();
    await expect(folder).toBeHidden();

    await tab('Backups').click();
    await expect(page.getByRole('radio', { name: 'English' })).toBeHidden();
    // Its three parts, one at a time.
    await expect(tab('Books')).toHaveAttribute('aria-selected', 'true');
    await expect(page.getByRole('button', { name: 'Export all books…' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Verify latest backups' })).toBeVisible();
    await expect(folder).toBeHidden();
    await tab('Database copies').click();
    await expect(page.getByRole('heading', { name: 'Automatic database backups' })).toBeVisible();
    // Each server start makes a copy, so there is at least one to restore.
    await expect(page.getByRole('button', { name: /^Restore / }).first()).toBeVisible();
    await tab('Folder & options').click();
    await folder.fill('/made-up/not/saved');
    await tab('Books').click();
    await tab('Books').press('ArrowLeft');
    await expect(tab('Folder & options')).toBeFocused();
    await expect(folder).toHaveValue('/made-up/not/saved');

    await tab('Backups').focus();
    await page.keyboard.press('ArrowDown');
    await expect(tab('Server')).toBeFocused();
    await page.keyboard.press('ArrowDown');
    await expect(language).toBeFocused();
    await expect(language).toHaveAttribute('aria-selected', 'true');
    await page.keyboard.press('ArrowDown');
    await expect(tab('Appearance')).toBeFocused();
    await expect(page.getByRole('radio', { name: 'Kaiti' })).toBeVisible();
    await page.keyboard.press('End');
    await expect(tab('Server')).toBeFocused();
    await page.keyboard.press('ArrowUp');
    await expect(tab('Backups')).toBeFocused();
    // The part that was open, and what was typed there, are still there.
    await expect(folder).toHaveValue('/made-up/not/saved');
    await page.keyboard.press('Home');
    await expect(language).toBeFocused();
  });

  test('the export dialog sends the writer to the Backups category', async ({ page, request }) => {
    await seedBook(request, 'E2E export link', async (add) => {
      await add('c1', 'chapter', null, 'One');
    });
    // Another test may have saved a folder; this one needs the dialog to find none.
    await page.route('**/api/settings/cold-backup', async (route) => {
      const response = await route.fetch();
      const body = await response.json();
      await route.fulfill({
        response,
        json: { ...body, settings: { ...body.settings, dir: null } },
      });
    });
    await page.goto('/');
    await page.getByRole('button', { name: 'Menu for E2E export link' }).click();
    await page.getByRole('menuitem', { name: 'Export cold backup…' }).click();
    await page.getByRole('dialog').getByRole('link', { name: 'Settings' }).click();
    await expect(page).toHaveURL(/\/settings\?category=backups&view=options$/);
    await expect(
      page.getByRole('textbox', { name: 'Cold backup folder (absolute path)' }),
    ).toBeVisible();
    await expect(page.getByRole('tab', { name: 'Backups' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
  });
});

test.describe('interface font (DISP-04)', () => {
  test('applies at once to app text only, survives a reload and can be reset', async ({
    page,
    request,
  }) => {
    const book = await seedBook(request, 'E2E fonts', async (add) => {
      await add('c1', 'chapter', null, 'Lettering');
    });
    await seedText(request, book.nodes.c1!.id, 'Made-up words.');
    await page.goto('/settings?category=appearance');
    const original = await bodyFont(page);
    expect(original).toMatch(/^system-ui/);

    await page.getByRole('radio', { name: 'Kaiti' }).check();
    expect(await bodyFont(page)).toContain('Kaiti SC');
    await expect(page.getByRole('tab', { name: 'Appearance' })).toHaveCSS(
      'font-family',
      /Kaiti SC/,
    );
    await page.reload();
    await expect(page.getByRole('radio', { name: 'Kaiti' })).toBeChecked();

    await openSection(page, book.id, book.nodes.c1!.id);
    await expect(page.locator('[data-testid="tree-row"] [data-kind]')).toHaveCSS(
      'font-family',
      /Kaiti SC/,
    );
    await expect(page.getByRole('button', { name: 'Structure' })).toHaveCSS(
      'font-family',
      /Kaiti SC/,
    );
    // The manuscript keeps the book's own editor font (DISP-01).
    await expect(editorOf(page).locator('p').first()).toHaveCSS('font-family', /^Georgia/);

    await page.goto('/settings?category=language');
    await page.getByRole('radio', { name: '简体中文' }).check();
    await page.getByRole('tab', { name: '外观' }).click();
    await expect(page.getByRole('radio', { name: '楷体' })).toBeChecked();
    await page.getByRole('radio', { name: '宋体' }).check();
    expect(await bodyFont(page)).toContain('Songti SC');
    await page.getByRole('radio', { name: '默认' }).check();
    expect(await bodyFont(page)).toBe(original);
  });
});

test.describe('app appearance (DISP-05)', () => {
  const DARK = 'rgb(28, 26, 24)';
  const LIGHT = 'rgb(250, 248, 244)';
  const body = (page: Page) => page.locator('body');

  test('Dark applies at once and survives a reload, leaving each book its editor theme', async ({
    page,
    request,
  }) => {
    const plain = await seedBook(request, 'E2E light book', async (add) => {
      await add('c1', 'chapter', null, 'Day');
    });
    const sepia = await seedBook(request, 'E2E sepia book', async (add) => {
      await add('c1', 'chapter', null, 'Old paper');
    });
    const patched = await request.patch(`/api/books/${sepia.id}`, {
      data: { display: { theme: 'sepia', backgroundColor: '#e8dfc8' } },
    });
    expect(patched.ok()).toBe(true);

    await page.goto('/settings?category=appearance');
    await expect(page.getByRole('radio', { name: 'Light' })).toBeChecked();
    await expect(body(page)).toHaveCSS('background-color', LIGHT);
    await page.getByRole('radio', { name: 'Dark' }).check();
    await expect(body(page)).toHaveCSS('background-color', DARK);
    await page.reload();
    await expect(page.getByRole('radio', { name: 'Dark' })).toBeChecked();
    await expect(body(page)).toHaveCSS('background-color', DARK);

    await page.getByRole('link', { name: 'Library' }).click();
    await expect(body(page)).toHaveCSS('background-color', DARK);

    await openSection(page, plain.id, plain.nodes.c1!.id);
    const panel = page.getByLabel('Editor', { exact: true });
    const sidebar = page.getByRole('complementary', { name: 'Manuscript' });
    await expect(sidebar).toHaveCSS('background-color', 'rgb(38, 35, 32)');
    await expect(panel).toHaveCSS('background-color', LIGHT);
    await expect(panel).toHaveCSS('color', 'rgb(43, 39, 35)');

    await openSection(page, sepia.id, sepia.nodes.c1!.id);
    await expect(panel).toHaveAttribute('data-theme', 'sepia');
    await expect(panel).toHaveCSS('background-color', 'rgb(232, 223, 200)');
  });

  test('System follows the operating system while the app is open', async ({ page }) => {
    await page.emulateMedia({ colorScheme: 'dark' });
    await page.goto('/settings?category=appearance');
    // The default is Light whatever the system says.
    await expect(body(page)).toHaveCSS('background-color', LIGHT);
    await page.getByRole('radio', { name: 'System' }).check();
    await expect(body(page)).toHaveCSS('background-color', DARK);
    await page.emulateMedia({ colorScheme: 'light' });
    await expect(body(page)).toHaveCSS('background-color', LIGHT);
    await page.emulateMedia({ colorScheme: 'dark' });
    await expect(body(page)).toHaveCSS('background-color', DARK);
    await page.getByRole('radio', { name: 'Light' }).check();
    await expect(body(page)).toHaveCSS('background-color', LIGHT);
  });
});

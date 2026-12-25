import { expect, test } from '@playwright/test';
import { seedBook } from './helpers.ts';

test.describe('backups settings (WS-05)', () => {
  test('one book at a time is picked from a list, with a count of those that are due', async ({
    page,
    request,
  }) => {
    const first = await seedBook(request, 'E2E pick first', async (add) => {
      await add('c1', 'chapter', null, 'One');
    });
    const second = await seedBook(request, 'E2E pick second', async (add) => {
      await add('c1', 'chapter', null, 'One');
    });
    await page.goto('/settings?category=backups');
    const picker = page.getByLabel('Book', { exact: true });
    await expect(page.getByText(/due for a cold backup: \d+/)).toBeVisible();

    for (const book of [second, first]) {
      await picker.selectOption(book.id);
      await expect(picker).toHaveValue(book.id);
      await expect(picker.locator('option:checked')).toHaveText(/\(backup due\)$/);
      await expect(page.getByRole('button', { name: 'Verify this backup' })).toBeDisabled();
    }
    await page.getByRole('button', { name: 'Export this book' }).click();
    await expect(page.getByRole('dialog', { name: 'Export “E2E pick first”' })).toBeVisible();
  });

  test('a long list of database copies shows the first five until asked for more', async ({
    page,
  }) => {
    const backups = Array.from({ length: 12 }, (_, i) => ({
      name: `novelstudio-20260101-0000${String(i).padStart(2, '0')}.db`,
      bytes: 1024,
      createdAt: '2026-01-01T00:00:00.000Z',
    }));
    await page.route('**/api/hot-backups', (route) =>
      route.fulfill({ json: { backups, pending: null, failed: null } }),
    );
    await page.goto('/settings?category=backups&view=copies');
    const rows = page.getByRole('list', { name: 'Automatic database backups' }).locator('li');
    await expect(rows).toHaveCount(5);
    await expect(page.getByText('Showing 5 of 12')).toBeVisible();
    await page.getByLabel('Show').selectOption({ label: '10' });
    await expect(rows).toHaveCount(10);
    await page.getByLabel('Show').selectOption({ label: 'All' });
    await expect(rows).toHaveCount(12);
  });
});

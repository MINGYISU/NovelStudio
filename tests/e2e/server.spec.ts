import { expect, test } from '@playwright/test';
import type { ServerStatus } from '../../src/shared/schemas/server.ts';

// These tests never stop, or set to stop, the shared test server: those requests are answered here.
// The real thing is covered by src/server/server-process.test.ts.

test.describe('server settings (SRV-01..03)', () => {
  test('shows what is running and remembers the stop-when-closed option', async ({ page }) => {
    let stopWhenClosed = false;
    const sent: unknown[] = [];
    let real: ServerStatus;
    await page.route('**/api/server/status', async (route) => {
      const response = await route.fetch();
      real = (await response.json()) as ServerStatus;
      await route.fulfill({ response, json: { ...real, stopWhenClosed } });
    });
    await page.route('**/api/server/settings', async (route) => {
      sent.push(route.request().postDataJSON());
      stopWhenClosed = true;
      await route.fulfill({ json: { ...real, stopWhenClosed } });
    });

    await page.goto('/');
    await page.getByRole('link', { name: 'Server OK · dev data' }).click();
    await expect(page.getByRole('tab', { name: 'Server' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    await expect(page.getByRole('status', { name: 'Server status' })).toHaveText('Running');
    await expect(page.getByText('Development data')).toBeVisible();
    await expect(page.getByText('Data folder')).toBeVisible();

    const box = page.getByLabel('Stop the server when all NovelStudio windows are closed');
    await expect(box).not.toBeChecked();
    await box.check();
    await expect(box).toBeChecked();
    expect(sent).toEqual([{ stopWhenClosed: true }]);
  });

  test('stopping asks first', async ({ page }) => {
    let stops = 0;
    await page.route('**/api/server/shutdown', async (route) => {
      stops += 1;
      await route.fulfill({ status: 202, json: { stopping: true } });
    });
    await page.goto('/settings?category=server');
    await page.getByRole('button', { name: 'Stop the server…' }).click();
    const dialog = page.getByRole('dialog', { name: 'Stop the server?' });
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    expect(stops).toBe(0);

    await page.getByRole('button', { name: 'Stop the server…' }).click();
    await dialog.getByRole('button', { name: 'Stop server' }).click();
    await expect(dialog).toHaveCount(0);
    expect(stops).toBe(1);
  });

  test('every page says when the server is gone', async ({ page }) => {
    await page.route('**/api/server/events', (route) => route.abort());
    await page.goto('/settings?category=server');
    await expect(page.getByRole('status', { name: 'Server status' })).toHaveText('Not running');
    await expect(page.getByText(/double-click NovelStudio\.command/)).toBeVisible();
    await expect(page.getByRole('button', { name: 'Stop the server…' })).toBeDisabled();
    await expect(
      page.getByRole('link', { name: 'The server is not running. Changes cannot be saved.' }),
    ).toBeVisible();
  });

  test('many open windows share one connection, so saving is never blocked', async ({
    context,
  }) => {
    // A browser allows six connections to one address; a connection per window would use them all.
    const pages = [];
    for (let i = 0; i < 8; i++) {
      const page = await context.newPage();
      await page.goto('/');
      pages.push(page);
    }
    const last = pages[7]!;
    const status = () =>
      last.evaluate(async () => {
        const response = await fetch('/api/books', { signal: AbortSignal.timeout(5000) });
        return response.status;
      });
    expect(await status()).toBe(200);

    // When the window holding the connection closes, another takes it over.
    const takenOver = Promise.race(
      pages.slice(1).map((page) => page.waitForRequest('**/api/server/events')),
    );
    await pages[0]!.close();
    await takenOver;
    expect(await status()).toBe(200);
  });
});

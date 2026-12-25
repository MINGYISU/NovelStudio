import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { seedBook, seedText } from './helpers.ts';

const V1_FIXTURE = path.resolve(
  import.meta.dirname,
  '../fixtures/cold-backup-v1/2026-10-20_184909Z__The-Lantern-Road.novelstudio.json',
);

let tmp: string;

test.beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'novelstudio-e2e-cold-'));
});
test.afterEach(() => {
  fs.rmSync(tmp, { recursive: true, force: true });
});

function card(page: Page, title: string) {
  return page.getByRole('listitem').filter({ has: page.getByRole('heading', { name: title }) });
}

test.describe('cold backup', () => {
  test('set a folder in Settings, export from the library, and the reminder badge updates', async ({
    page,
    request,
  }) => {
    const book = await seedBook(request, 'E2E cold export', async (add) => {
      await add('c1', 'chapter', null, 'Only chapter');
    });
    await seedText(request, book.nodes.c1!.id, 'Made-up words for the backup.');

    await page.goto('/settings?category=backups&view=options');
    await page.getByRole('textbox', { name: 'Cold backup folder (absolute path)' }).fill(tmp);
    await page.getByRole('button', { name: 'Validate' }).click();
    await expect(page.getByText('This folder is ready for cold backups.')).toBeVisible();
    await page.getByRole('button', { name: 'Save settings' }).click();
    await expect(page.getByText('Saved.')).toBeVisible();

    await page.goto('/');
    const thisCard = card(page, 'E2E cold export');
    await expect(thisCard.getByTestId('backup-badge')).toHaveText('Never backed up');
    await thisCard.getByRole('button', { name: 'Menu for E2E cold export' }).click();
    await page.getByRole('menuitem', { name: 'Export cold backup…' }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByRole('button', { name: 'Export' }).click();
    await expect(dialog.getByLabel('Export result')).toContainText('Verified');
    await dialog.getByRole('button', { name: 'Close' }).click();
    await expect(thisCard.getByTestId('backup-badge')).toContainText('Backed up');

    const bookFolder = path.join(
      tmp,
      fs.readdirSync(tmp).find((n) => n.startsWith('E2E-cold-export__'))!,
    );
    const backups = fs.readdirSync(bookFolder);
    expect(backups).toHaveLength(1);
    expect(backups[0]).toMatch(/^\d{4}-\d{2}-\d{2}_\d{6}Z__E2E-cold-export\.novelstudio$/);
    const folder = path.join(bookFolder, backups[0]!);
    expect(fs.readdirSync(folder)).toEqual(
      expect.arrayContaining([
        'README.txt',
        'manifest.json',
        'book.json',
        'SHA256SUMS',
        'manuscript',
      ]),
    );
    expect(fs.readFileSync(path.join(folder, 'README.txt'), 'utf8')).toMatch(
      /^NovelStudio cold backup/,
    );
    if (process.platform === 'darwin') {
      // The documented manual check, run for real.
      execFileSync('shasum', ['-a', '256', '-c', 'SHA256SUMS'], { cwd: folder });
    }
    const section = fs
      .readdirSync(path.join(folder, 'manuscript'))
      .find((n) => !n.endsWith('.json'))!;
    expect(fs.readFileSync(path.join(folder, 'manuscript', section, 'text.txt'), 'utf8')).toBe(
      'Made-up words for the backup.\n',
    );
    const index = JSON.parse(
      fs.readFileSync(path.join(folder, 'manuscript', 'index.json'), 'utf8'),
    ) as { entries: { displayTitle: string }[] };
    expect(index.entries[0]).toMatchObject({ displayTitle: 'Chapter 1 — Only chapter' });
  });

  test('"Verify latest backups" checks the newest v2 folder and shows a problem when a file changed', async ({
    page,
    request,
  }) => {
    const book = await seedBook(request, 'E2E cold verify', async (add) => {
      await add('c1', 'chapter', null, 'Check me');
    });
    await seedText(request, book.nodes.c1!.id, 'Words to be checked later.');
    const exported = await request.post(`/api/books/${book.id}/cold-backup`, {
      data: { dir: tmp },
    });
    const { result } = (await exported.json()) as { result: { folder: string } };

    await page.goto('/settings?category=backups');
    // Pick this book, then check only its backup.
    await page.getByLabel('Book', { exact: true }).selectOption(book.id);
    await expect(page.getByText(result.folder)).toBeVisible();
    await page.getByRole('button', { name: 'Verify this backup' }).click();
    const results = page.getByLabel('Verification results');
    await expect(results).toContainText('OK');
    await expect(results).toContainText(result.folder);

    const section = fs
      .readdirSync(path.join(result.folder, 'manuscript'))
      .find((n) => !n.endsWith('.json'))!;
    const text = path.join(result.folder, 'manuscript', section, 'text.txt');
    fs.writeFileSync(text, fs.readFileSync(text, 'utf8').replace('Words', 'Wards'));
    await page.getByRole('button', { name: 'Verify this backup' }).click();
    await expect(results).toContainText('Problem');
    await expect(results).toContainText('does not match its checksum');
  });

  test('exporting to a missing folder fails clearly and writes nothing', async ({
    page,
    request,
  }) => {
    await seedBook(request, 'E2E cold missing', async (add) => {
      await add('c1', 'chapter', null, 'One');
    });
    const missing = path.join(tmp, 'unplugged', 'drive');
    await page.goto('/');
    await card(page, 'E2E cold missing')
      .getByRole('button', { name: 'Menu for E2E cold missing' })
      .click();
    await page.getByRole('menuitem', { name: 'Export cold backup…' }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByRole('radio', { name: /Another folder/ }).check();
    await dialog.getByRole('textbox', { name: 'Folder (absolute path)' }).fill(missing);
    await dialog.getByRole('button', { name: 'Export' }).click();
    await expect(dialog.getByRole('alert')).toContainText('is not available');
    expect(fs.existsSync(path.join(tmp, 'unplugged'))).toBe(false);
    expect(fs.readdirSync(tmp)).toEqual([]);
  });

  test('imports a backup folder as a new book, and offers "Import anyway" for a changed file', async ({
    page,
    request,
  }) => {
    const book = await seedBook(request, 'E2E cold import', async (add) => {
      await add('c1', 'chapter', null, 'Keep me');
    });
    await seedText(request, book.nodes.c1!.id, 'Words that must come back.');
    const exported = await request.post(`/api/books/${book.id}/cold-backup`, {
      data: { dir: tmp },
    });
    expect(exported.ok()).toBe(true);
    const { result } = (await exported.json()) as { result: { folder: string } };

    await page.goto('/');
    await page.getByRole('button', { name: 'New' }).click();
    await page.getByRole('menuitem', { name: 'Import cold backup…' }).click();
    const dialog = page.getByRole('dialog');
    await dialog
      .getByRole('textbox', { name: 'Backup folder (absolute path)' })
      .fill(result.folder);
    await dialog.getByRole('button', { name: 'Import', exact: true }).click();
    await expect(dialog.getByRole('status')).toContainText('Imported “E2E cold import (restored');
    await dialog.getByRole('button', { name: 'Open book' }).click();
    await expect(
      page.getByRole('heading', { level: 1, name: /E2E cold import \(restored/ }),
    ).toBeVisible();
    await expect(page.getByLabel('Manuscript')).toContainText('Keep me');

    // One changed letter: the folder no longer matches SHA256SUMS, so the app asks first.
    const section = fs
      .readdirSync(path.join(result.folder, 'manuscript'))
      .find((n) => !n.endsWith('.json'))!;
    const text = path.join(result.folder, 'manuscript', section, 'text.txt');
    fs.writeFileSync(text, fs.readFileSync(text, 'utf8').replace('Words', 'Wards'));
    await page.goto('/');
    await page.getByRole('button', { name: 'New' }).click();
    await page.getByRole('menuitem', { name: 'Import cold backup…' }).click();
    const again = page.getByRole('dialog');
    await again.getByRole('textbox', { name: 'Backup folder (absolute path)' }).fill(result.folder);
    await again.getByRole('button', { name: 'Import', exact: true }).click();
    await expect(again.getByRole('alert')).toContainText('does not match');

    // Choosing another backup clears the warning, so "Import anyway" never carries over to it.
    const field = again.getByRole('textbox', { name: 'Backup folder (absolute path)' });
    await field.fill(`${result.folder}-other`);
    await expect(again.getByRole('button', { name: 'Import anyway' })).toHaveCount(0);
    await expect(again.getByRole('alert')).toHaveCount(0);
    await field.fill(result.folder);
    await again.getByRole('button', { name: 'Import', exact: true }).click();
    await expect(again.getByRole('alert')).toContainText('does not match');

    await again.getByRole('button', { name: 'Import anyway' }).click();
    await expect(again.getByRole('status')).toContainText(
      'The backup did not match its checksums. It was imported anyway',
    );
  });

  test('a folder that is not a backup is refused with a clear message', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('button', { name: 'New' }).click();
    await page.getByRole('menuitem', { name: 'Import cold backup…' }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByRole('textbox', { name: 'Backup folder (absolute path)' }).fill(tmp);
    await dialog.getByRole('button', { name: 'Import', exact: true }).click();
    await expect(dialog.getByRole('alert')).toContainText('manifest.json is missing');
    await expect(dialog.getByRole('button', { name: 'Import anyway' })).toHaveCount(0);
  });

  test('imports an older single-file backup (v1) and still offers "Import anyway" for a bad checksum', async ({
    page,
  }) => {
    const sidecar = path.join(tmp, 'v1.novelstudio.json.sha256');
    const copy = path.join(tmp, 'v1.novelstudio.json');
    fs.copyFileSync(V1_FIXTURE, copy);

    await page.goto('/');
    await page.getByRole('button', { name: 'New' }).click();
    await page.getByRole('menuitem', { name: 'Import cold backup…' }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByRole('radio', { name: /Older single-file backup/ }).check();
    await dialog.getByLabel('Backup file').setInputFiles(copy);
    await dialog.getByRole('button', { name: 'Import', exact: true }).click();
    await expect(dialog.getByRole('status')).toContainText('Imported “The Lantern Road');
    await dialog.getByRole('button', { name: 'Close' }).click();

    // A sidecar that names another hash is a mismatch the person can override.
    fs.writeFileSync(sidecar, `${'0'.repeat(64)}  v1.novelstudio.json\n`);
    await page.goto('/');
    await page.getByRole('button', { name: 'New' }).click();
    await page.getByRole('menuitem', { name: 'Import cold backup…' }).click();
    const again = page.getByRole('dialog');
    await again.getByRole('radio', { name: /Older single-file backup/ }).check();
    await again.getByLabel('Backup file').setInputFiles(copy);
    await again.getByLabel('Checksum file').setInputFiles(sidecar);
    await again.getByRole('button', { name: 'Import', exact: true }).click();
    await expect(again.getByRole('alert')).toContainText('does not match');
    await again.getByRole('button', { name: 'Import anyway' }).click();
    await expect(again.getByRole('status')).toContainText(
      'The backup did not match its checksums. It was imported anyway',
    );
  });
});

import { expect, test, type APIRequestContext, type Locator, type Page } from '@playwright/test';
import {
  editorOf,
  makePng,
  openSection,
  savedText,
  seedBook,
  seedText,
  uploadImage,
} from './helpers.ts';

interface ApiNote {
  id: string;
  nodeId: string;
  body: string;
  anchorState: 'present' | 'missing';
  deletedAt: string | null;
}

async function seed(request: APIRequestContext, title: string, ...texts: string[]) {
  const book = await seedBook(request, title, async (add) => {
    for (const [i] of texts.entries()) await add(`c${i + 1}`, 'chapter', null, `Ch${i + 1}`);
  });
  for (const [i, text] of texts.entries())
    await seedText(request, book.nodes[`c${i + 1}`]!.id, text);
  return book;
}

async function apiNotes(request: APIRequestContext, nodeId: string): Promise<ApiNote[]> {
  const res = await request.get(`/api/nodes/${nodeId}/notes`);
  expect(res.ok()).toBe(true);
  return ((await res.json()) as { notes: ApiNote[] }).notes;
}

const stored = async (request: APIRequestContext, nodeId: string): Promise<string> =>
  JSON.stringify(
    ((await (await request.get(`/api/nodes/${nodeId}`)).json()) as { node: { content: unknown } })
      .node.content,
  );

/** Selects the first occurrence of `text` in the editor. */
async function select(page: Page, text: string): Promise<void> {
  // Collapse first, so that "Add note" becoming enabled shows the editor took the new selection.
  await caretAtEnd(page);
  await editorOf(page).evaluate((root, wanted) => {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    const nodes: Text[] = [];
    while (walker.nextNode()) nodes.push(walker.currentNode as Text);
    const all = nodes.map((n) => n.data).join('');
    const start = all.indexOf(wanted);
    if (start < 0) throw new Error(`"${wanted}" is not in the editor`);
    const point = (offset: number): [Text, number] => {
      let rest = offset;
      for (const node of nodes) {
        if (rest <= node.length) return [node, rest];
        rest -= node.length;
      }
      throw new Error('offset out of range');
    };
    const range = document.createRange();
    range.setStart(...point(start));
    range.setEnd(...point(start + wanted.length));
    const selection = window.getSelection()!;
    selection.removeAllRanges();
    selection.addRange(range);
  }, text);
  await expect(page.getByRole('button', { name: 'Add note' })).toBeEnabled();
}

async function addNote(page: Page, passage: string, body: string): Promise<void> {
  await select(page, passage);
  await page.getByRole('button', { name: 'Add note' }).click();
  const dialog = page.getByRole('dialog', { name: 'New note' });
  await dialog.getByLabel('Note text').fill(body);
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog).toBeHidden();
}

const panel = (page: Page): Locator => page.getByRole('region', { name: 'Passage notes' });
const noteItems = (page: Page, state = 'present'): Locator =>
  panel(page).locator(`[data-testid="note"][data-state="${state}"]`);
const marked = (page: Page): Locator => editorOf(page).locator('.author-note-text');

async function caretAtEnd(page: Page): Promise<void> {
  await editorOf(page).focus();
  await editorOf(page).evaluate((root) => {
    const last = root.querySelector('p:last-of-type')!;
    window.getSelection()!.collapse(last, last.childNodes.length);
  });
  // The editor has taken the new cursor once nothing is selected any more.
  await expect(page.getByRole('button', { name: 'Add note' })).toBeDisabled();
}

const saved = (page: Page) => expect(page.getByTestId('save-status')).toContainText('Saved');

test.describe('private passage notes', () => {
  test('add, overlap, edit, history, hide markers and reload', async ({ page, request }) => {
    const book = await seed(request, 'E2E notes basics', '春天来了。 The river was wide and cold.');
    const nodeId = book.nodes.c1!.id;
    await openSection(page, book.id, nodeId);

    await addNote(page, 'river was wide', 'check the river’s width');
    await addNote(page, 'wide and cold', '注意：季节');
    await expect(noteItems(page)).toHaveCount(2);
    await expect(noteItems(page).nth(0)).toContainText('check the river’s width');
    await expect(noteItems(page).nth(1)).toContainText('注意：季节');
    expect(await stored(request, nodeId)).not.toContain('check the river');

    // Typing at the edge of a passage does not extend it.
    await caretAtEnd(page);
    await page.keyboard.type(' Then dawn.');
    await expect(marked(page).filter({ hasText: 'dawn' })).toHaveCount(0);

    await noteItems(page).nth(0).getByRole('button', { name: 'Edit' }).click();
    await noteItems(page).nth(0).getByLabel('Note text').fill('the river is narrower upstream');
    await noteItems(page).nth(0).getByRole('button', { name: 'Save' }).click();
    await expect(noteItems(page).nth(0)).toContainText('narrower upstream');

    await noteItems(page).nth(0).getByRole('button', { name: 'History' }).click();
    const history = page.getByRole('dialog', { name: 'Note history' });
    await history.getByRole('button', { name: 'Restore this version' }).click();
    await expect(noteItems(page).nth(0)).toContainText('check the river’s width');

    await noteItems(page).nth(1).getByTitle('Show this passage').click();
    await expect
      .poll(() => page.evaluate(() => window.getSelection()!.toString()))
      .toBe('wide and cold');

    await expect(marked(page).first()).toHaveCSS('text-decoration-style', 'dotted');
    await page.getByRole('button', { name: 'Hide note markers' }).click();
    await expect(marked(page).first()).toHaveCSS('text-decoration-line', 'none');
    await page.reload();
    await expect(noteItems(page)).toHaveCount(2);
    await expect(marked(page).first()).toHaveCSS('text-decoration-line', 'none');
    await page.getByRole('button', { name: 'Show note markers' }).click();
    await expect(marked(page).first()).toHaveCSS('text-decoration-style', 'dotted');
  });

  test('a removed passage leaves a recoverable note; delete keeps it too', async ({
    page,
    request,
  }) => {
    const book = await seed(request, 'E2E notes missing', 'Alpha beta gamma delta.');
    const nodeId = book.nodes.c1!.id;
    await openSection(page, book.id, nodeId);
    await addNote(page, 'beta', 'about beta');

    await select(page, 'beta');
    await page.keyboard.press('Backspace');
    await expect(noteItems(page, 'missing')).toContainText('about beta');
    await page.keyboard.press('ControlOrMeta+z');
    await expect(noteItems(page)).toContainText('about beta');

    await select(page, 'beta');
    await page.keyboard.press('Backspace');
    await saved(page);
    await expect
      .poll(async () => (await apiNotes(request, nodeId))[0]?.anchorState)
      .toBe('missing');
    await select(page, 'gamma');
    await noteItems(page, 'missing').getByRole('button', { name: 'Reattach to selection' }).click();
    await expect(noteItems(page)).toContainText('about beta');
    await expect(marked(page)).toHaveText('gamma');

    await noteItems(page).getByRole('button', { name: 'Delete' }).click();
    await expect(noteItems(page)).toHaveCount(0);
    await expect(marked(page)).toHaveCount(0);
    await expect.poll(() => stored(request, nodeId)).not.toContain('authorNoteAnchor');
    await panel(page).getByText('Deleted notes (1)').click();
    await noteItems(page, 'deleted').getByRole('button', { name: 'History' }).click();
    await page
      .getByRole('dialog', { name: 'Note history' })
      .getByRole('button', { name: 'Restore this version' })
      .first()
      .click();
    await expect(noteItems(page, 'missing')).toContainText('about beta');
    await page.reload();
    await expect(noteItems(page, 'missing')).toContainText('about beta');
  });

  test('cut and paste moves a note; copy, duplicate and other books get prose only', async ({
    page,
    request,
  }) => {
    const book = await seed(request, 'E2E notes move', 'Keep this. Move this. Stay.', 'Second.');
    const other = await seed(request, 'E2E notes elsewhere', 'Other book.');
    const first = book.nodes.c1!.id;
    const second = book.nodes.c2!.id;
    await openSection(page, book.id, first);
    await addNote(page, 'Move this.', 'sentinel-note-body');
    const noteId = (await apiNotes(request, first))[0]!.id;

    // What any other program would receive.
    const copied = await (async () => {
      await select(page, 'Move this.');
      return editorOf(page).evaluate((root) => {
        const data = new DataTransfer();
        root.dispatchEvent(
          new ClipboardEvent('copy', { clipboardData: data, bubbles: true, cancelable: true }),
        );
        return {
          types: [...data.types],
          html: data.getData('text/html'),
          text: data.getData('text/plain'),
        };
      });
    })();
    expect(copied.text).toBe('Move this.');
    expect(copied.html).toContain('Move this.');
    for (const secret of [noteId, 'sentinel-note-body', 'data-author-note'])
      expect(copied.html).not.toContain(secret);

    // Copy and paste: prose only.
    await select(page, 'Move this.');
    await page.keyboard.press('ControlOrMeta+c');
    await caretAtEnd(page);
    await page.keyboard.press('ControlOrMeta+v');
    await expect(editorOf(page)).toContainText('Stay.Move this.');
    await expect(marked(page)).toHaveCount(1);
    await page.keyboard.press('ControlOrMeta+z');

    // Cut and paste into another section of the same book: the note goes along, once.
    await select(page, 'Move this.');
    await page.keyboard.press('ControlOrMeta+x');
    await expect(marked(page)).toHaveCount(0);
    await page.getByTestId('tree-row').filter({ hasText: 'Ch2' }).click();
    await expect(editorOf(page)).toContainText('Second.');
    await caretAtEnd(page);
    await page.keyboard.press('ControlOrMeta+v');
    await expect
      .poll(async () => (await apiNotes(request, second)).map((n) => n.id))
      .toEqual([noteId]);
    expect(await apiNotes(request, first)).toEqual([]);
    await expect(noteItems(page)).toContainText('sentinel-note-body');
    await expect(marked(page)).toHaveText('Move this.');
    await page.keyboard.press('ControlOrMeta+v');
    await expect(editorOf(page)).toContainText('Move this.Move this.');
    await expect(marked(page)).toHaveText('Move this.');

    // A duplicated section has the text and no notes.
    const duplicate = await request.post(`/api/nodes/${second}/duplicate`);
    expect(duplicate.ok()).toBe(true);
    const copy = ((await duplicate.json()) as { node: { id: string } }).node.id;
    expect(await savedText(request, copy)).toContain('Move this.');
    expect(await stored(request, copy)).not.toContain('authorNoteAnchor');
    expect(await apiNotes(request, copy)).toEqual([]);

    // Cut here, paste into another book: prose only, and the note keeps its text.
    await select(page, 'Move this.');
    await page.keyboard.press('ControlOrMeta+x');
    await saved(page);
    await openSection(page, other.id, other.nodes.c1!.id);
    await caretAtEnd(page);
    await page.keyboard.press('ControlOrMeta+v');
    await expect(editorOf(page)).toContainText('Other book.Move this.');
    await saved(page);
    expect(await stored(request, other.nodes.c1!.id)).not.toContain('authorNoteAnchor');
    expect(await apiNotes(request, other.nodes.c1!.id)).toEqual([]);
    expect(await apiNotes(request, second)).toMatchObject([
      { id: noteId, anchorState: 'missing', deletedAt: null },
    ]);
  });

  test('a failed save keeps the draft; a stale section or note is never overwritten', async ({
    page,
    request,
  }) => {
    const book = await seed(request, 'E2E notes failures', 'Fragile words here.');
    const nodeId = book.nodes.c1!.id;
    await openSection(page, book.id, nodeId);

    await page.route('**/api/nodes/*/notes', (route) =>
      route.request().method() === 'POST' ? route.abort() : route.continue(),
    );
    await select(page, 'Fragile');
    await page.getByRole('button', { name: 'Add note' }).click();
    const dialog = page.getByRole('dialog', { name: 'New note' });
    await dialog.getByLabel('Note text').fill('precious draft');
    await dialog.getByRole('button', { name: 'Save' }).click();
    await expect(dialog.getByRole('alert')).toContainText('not saved');
    await expect(dialog.getByRole('button', { name: 'Copy draft' })).toBeVisible();
    await expect(marked(page)).toHaveCount(0);
    expect(await apiNotes(request, nodeId)).toEqual([]);
    // Closing the dialog keeps the draft, and leaving the page asks first.
    await page.keyboard.press('Escape');
    await expect(panel(page).getByTestId('note-draft')).toContainText('precious draft');
    expect(
      await page.evaluate(
        () => !window.dispatchEvent(new Event('beforeunload', { cancelable: true })),
      ),
    ).toBe(true);
    await page.unroute('**/api/nodes/*/notes');
    await select(page, 'Fragile');
    await page.getByRole('button', { name: 'Add note' }).click();
    await expect(dialog.getByLabel('Note text')).toHaveValue('precious draft');
    await dialog.getByRole('button', { name: 'Save' }).click();
    await expect(noteItems(page)).toContainText('precious draft');

    // Edited in another tab meanwhile.
    await noteItems(page).getByRole('button', { name: 'Edit' }).click();
    const [note] = await apiNotes(request, nodeId);
    const elsewhere = await request.patch(`/api/notes/${note!.id}`, {
      data: { body: 'from another tab', noteRev: 0 },
    });
    expect(elsewhere.ok()).toBe(true);
    await noteItems(page).getByLabel('Note text').fill('from this tab');
    await noteItems(page).getByRole('button', { name: 'Save' }).click();
    await expect(noteItems(page).getByRole('alert')).toContainText('not saved');
    await expect(noteItems(page).getByLabel('Note text')).toHaveValue('from this tab');
    expect((await apiNotes(request, nodeId))[0]!.body).toBe('from another tab');
    await noteItems(page).getByRole('button', { name: 'Cancel' }).click();

    // The section changed in another tab: no note is created on the old text.
    const current = (await (await request.get(`/api/nodes/${nodeId}`)).json()) as {
      node: { rev: number };
    };
    const changed = await request.put(`/api/nodes/${nodeId}/content`, {
      data: {
        rev: current.node.rev,
        content: {
          type: 'doc',
          content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Newer words.' }] }],
        },
      },
    });
    expect(changed.ok()).toBe(true);
    await select(page, 'words');
    await page.getByRole('button', { name: 'Add note' }).click();
    await dialog.getByLabel('Note text').fill('too late');
    await dialog.getByRole('button', { name: 'Save' }).click();
    await expect(dialog.getByRole('alert')).toContainText('not saved');
    expect(await savedText(request, nodeId)).toBe('Newer words.');
    expect(await apiNotes(request, nodeId)).toHaveLength(1);
  });

  test('notes live beside foreshadow anchors and images, and move by dragging', async ({
    page,
    request,
  }) => {
    const book = await seed(request, 'E2E notes coexist');
    const added = await request.post(`/api/books/${book.id}/nodes`, {
      data: { kind: 'chapter', parentId: null, title: 'Mixed' },
    });
    const nodeId = ((await added.json()) as { node: { id: string } }).node.id;
    const image = await uploadImage(request, book.id, makePng(40, 30, [120, 90, 60]));
    const occurrenceId = 'aaaaaaaa-1111-4111-8111-111111111111';
    const put = await request.put(`/api/nodes/${nodeId}/content`, {
      data: {
        rev: 0,
        content: {
          type: 'doc',
          content: [
            {
              type: 'paragraph',
              content: [
                {
                  type: 'text',
                  text: 'The lantern',
                  marks: [{ type: 'foreshadowAnchor', attrs: { occurrenceId } }],
                },
                { type: 'text', text: ' flickered twice.' },
              ],
            },
            { type: 'image', attrs: { assetId: image, size: 'medium', caption: 'A lamp' } },
            { type: 'paragraph', content: [{ type: 'text', text: 'Morning came.' }] },
          ],
        },
      },
    });
    expect(put.ok()).toBe(true);
    await openSection(page, book.id, nodeId);
    await addNote(page, 'lantern flickered', 'ties to the ending');

    const anchored = editorOf(page).locator('[data-foreshadow-anchor]');
    await expect(anchored).not.toHaveCount(0);
    await expect(editorOf(page).locator('img')).toHaveCount(1);
    await saved(page);
    const before = await stored(request, nodeId);
    for (const kept of [occurrenceId, image, 'authorNoteAnchor']) expect(before).toContain(kept);

    // Drag the annotated words to the end of the last paragraph.
    await select(page, 'flickered');
    const from = await marked(page).filter({ hasText: 'flickered' }).first().boundingBox();
    const last = editorOf(page).locator('p').last();
    const to = await last.boundingBox();
    // Headless Chromium does not start a native text drag from the mouse, so send its events.
    await editorOf(page).evaluate(
      (root, [fromX, fromY, toX, toY]) => {
        const data = new DataTransfer();
        const send = (type: string, x: number, y: number) =>
          document.elementFromPoint(x, y)!.dispatchEvent(
            new DragEvent(type, {
              dataTransfer: data,
              clientX: x,
              clientY: y,
              bubbles: true,
              cancelable: true,
            }),
          );
        send('dragstart', fromX!, fromY!);
        send('drop', toX!, toY!);
        root.dispatchEvent(new DragEvent('dragend', { bubbles: true }));
      },
      [
        from!.x + from!.width / 2,
        from!.y + from!.height / 2,
        to!.x + to!.width - 4,
        to!.y + to!.height / 2,
      ],
    );
    await expect(last).toContainText('flickered');
    await expect(last.locator('.author-note-text')).toHaveText('flickered');
    // The dropped words stay selected.
    await expect
      .poll(() => page.evaluate(() => window.getSelection()!.toString()))
      .toBe('flickered');
    await expect(noteItems(page)).toContainText('ties to the ending');
    await saved(page);
    expect((await apiNotes(request, nodeId))[0]!.anchorState).toBe('present');
  });

  test('when a moved note cannot be transferred, the text stays and the note is not taken', async ({
    page,
    request,
  }) => {
    const book = await seed(request, 'E2E notes transfer failure', 'Carry me. Stay.', 'Second.');
    const first = book.nodes.c1!.id;
    const second = book.nodes.c2!.id;
    await openSection(page, book.id, first);
    await addNote(page, 'Carry me.', 'must not get lost');
    await page.route('**/api/nodes/*/notes/transfer', (route) => route.abort());
    await select(page, 'Carry me.');
    await page.keyboard.press('ControlOrMeta+x');
    await page.getByTestId('tree-row').filter({ hasText: 'Ch2' }).click();
    await expect(editorOf(page)).toContainText('Second.');
    await caretAtEnd(page);
    await page.keyboard.press('ControlOrMeta+v');
    await expect(page.getByText('its notes stayed in the original section')).toBeVisible();
    await expect(editorOf(page)).toContainText('Second.Carry me.');
    await saved(page);
    expect(await stored(request, second)).not.toContain('authorNoteAnchor');
    expect(await apiNotes(request, first)).toMatchObject([
      { body: 'must not get lost', anchorState: 'missing', deletedAt: null },
    ]);
  });
});

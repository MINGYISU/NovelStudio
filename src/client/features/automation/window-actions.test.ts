import { describe, expect, it, vi } from 'vitest';
import type { ActionResult } from '../../../shared/schemas/window-control.ts';
import { describePath } from './location.ts';
import { createActionRunner, type ActMessage, type Screen } from './window-actions.ts';

const message = (over: Partial<ActMessage> = {}): ActMessage => ({
  type: 'act',
  requestId: 'request',
  windowId: 'window',
  expiresAt: 1_000,
  command: { type: 'view', view: 'codex' },
  ...over,
});

function setup(over: Partial<Screen> = {}) {
  let time = 0;
  const screen: Screen = {
    enabled: () => true,
    busy: () => false,
    save: vi.fn(() => Promise.resolve(true)),
    show: vi.fn<Screen['show']>(() => Promise.resolve('done')),
    visible: () => true,
    ...over,
  };
  const results: ActionResult['result'][] = [];
  const run = createActionRunner({
    windowId: 'window',
    screen,
    report: (r) => results.push(r.result),
    now: () => time,
  });
  return { screen, results, run, clock: (t: number) => (time = t) };
}

describe('a window asked to show something (CLI-05, CLI-06)', () => {
  it('saves first, shows it, and only then says done', async () => {
    const { screen, results, run } = setup();
    await run(message());
    expect(screen.save).toHaveBeenCalledWith(1_000);
    expect(screen.show).toHaveBeenCalledWith({ type: 'view', view: 'codex' }, 1_000);
    expect(results).toEqual(['done']);
  });

  it('ignores a request for another window, a late one and a repeat', async () => {
    const { screen, results, run, clock } = setup();
    await run(message({ windowId: 'another' }));
    await run(message());
    await run(message());
    clock(1_001);
    await run(message({ requestId: 'late' }));
    expect(screen.show).toHaveBeenCalledTimes(1);
    expect(results).toEqual(['done']);
  });

  it.each([
    ['command control is off', { enabled: () => false }, 'control_off'],
    ['it holds unsaved work or is composing', { busy: () => true }, 'busy'],
    ['something could not be saved', { save: () => Promise.resolve(false) }, 'busy'],
  ] as const)('shows nothing when %s', async (_why, over, expected) => {
    const { screen, results, run } = setup(over);
    await run(message());
    expect(screen.show).not.toHaveBeenCalled();
    expect(results).toEqual([expected]);
  });

  it('looks again after saving, which takes a while', async () => {
    let on = true;
    const switched = setup({
      enabled: () => on,
      save: () => Promise.resolve(!(on = false)),
    });
    await switched.run(message());
    expect(switched.results).toEqual(['control_off']);

    const late = setup();
    vi.mocked(late.screen.save).mockImplementation(() => {
      late.clock(2_000);
      return Promise.resolve(true);
    });
    await late.run(message());
    expect(late.screen.show).not.toHaveBeenCalled();
    expect(late.results).toEqual(['busy']);
  });

  it('does one thing at a time', async () => {
    let finish = () => {};
    const { results, run } = setup({
      show: () => new Promise((resolve) => (finish = () => resolve('done'))),
    });
    const first = run(message());
    await run(message({ requestId: 'second' }));
    expect(results).toEqual(['busy']);
    finish();
    await first;
    expect(results).toEqual(['busy', 'done']);
  });

  it('claims nothing when showing it fails', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { results, run } = setup({ show: () => Promise.reject(new Error('gone')) });
    await run(message());
    expect(results).toEqual(['not_shown']);
    log.mockRestore();
  });
});

describe('what an address shows', () => {
  it.each([
    ['/', { page: 'library', bookId: null, sectionId: null }],
    ['/trash', { page: 'trash', bookId: null, sectionId: null }],
    ['/settings', { page: 'settings', bookId: null, sectionId: null }],
    ['/book/b/manuscript', { page: 'manuscript', bookId: 'b', sectionId: null }],
    ['/book/b/manuscript/n', { page: 'manuscript', bookId: 'b', sectionId: 'n' }],
    ['/book/b/codex/entry', { page: 'codex', bookId: 'b', sectionId: null }],
    ['/book/b/nothing', { page: 'library', bookId: null, sectionId: null }],
  ])('%s', (path, place) => {
    expect(describePath(path)).toEqual(place);
  });
});

import { describe, expect, it } from 'vitest';
import type { Affected } from '../../../shared/schemas/automation.ts';
import { isBusy, type WindowWork } from './busy.ts';
import { entryHold, holdUnsaved, isHeld, synopsisHold, titleHold } from './unsaved-registry.ts';

const nothing: WindowWork = {
  sectionUnsaved: () => false,
  noteDraft: () => false,
  titleDraft: () => false,
  held: () => false,
  treeBusy: () => false,
  composing: () => false,
};

const affected = (parts: Partial<Affected>): Affected => ({
  bookId: 'book',
  text: [],
  titles: [],
  entries: [],
  tree: false,
  ...parts,
});

describe('whether a window has unsaved work on what would change (CLI-07)', () => {
  const work = (parts: Partial<WindowWork>): WindowWork => ({ ...nothing, ...parts });
  const is = (id: string) => (other: string) => other === id;

  it('is free when nothing is pending', () => {
    const all = affected({ text: ['s'], titles: ['s'], entries: ['e'], tree: true });
    expect(isBusy(all, nothing)).toBe(false);
  });

  it('counts unsaved text and note drafts of the section, and of no other', () => {
    const change = affected({ text: ['s'] });
    expect(isBusy(change, work({ sectionUnsaved: is('s') }))).toBe(true);
    expect(isBusy(change, work({ noteDraft: is('s') }))).toBe(true);
    expect(isBusy(change, work({ sectionUnsaved: is('other') }))).toBe(false);
  });

  it('counts titles, synopses and codex drafts', () => {
    const rename = affected({ titles: ['s'] });
    expect(isBusy(rename, work({ titleDraft: is('s') }))).toBe(true);
    expect(isBusy(rename, work({ held: is(titleHold('s')) }))).toBe(true);
    expect(isBusy(rename, work({ held: is(synopsisHold('s')) }))).toBe(true);
    expect(isBusy(affected({ entries: ['e'] }), work({ held: is(entryHold('e')) }))).toBe(true);
    expect(isBusy(affected({ entries: ['e'] }), work({ held: is(entryHold('x')) }))).toBe(false);
  });

  it('counts a tree change on its way only for moves and trashing', () => {
    const treeBusy = work({ treeBusy: is('book') });
    expect(isBusy(affected({ tree: true }), treeBusy)).toBe(true);
    expect(isBusy(affected({ text: ['s'] }), treeBusy)).toBe(false);
  });

  it('waits out an input method that is composing', () => {
    expect(isBusy(affected({ text: ['s'] }), work({ composing: () => true }))).toBe(true);
    expect(isBusy(affected({ tree: true }), work({ composing: () => true }))).toBe(false);
  });
});

describe('the registry of held text', () => {
  it('stays held until every holder has let go, once each', () => {
    const first = holdUnsaved('key');
    const second = holdUnsaved('key');
    first();
    first();
    expect(isHeld('key')).toBe(true);
    second();
    expect(isHeld('key')).toBe(false);
  });
});

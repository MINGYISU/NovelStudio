import { beforeEach, describe, expect, it } from 'vitest';
import { initialTitle, titleKeyAction, useTitleDrafts } from './title-edit.ts';

const key = (name: string, extra: { isComposing?: boolean; keyCode?: number } = {}) => ({
  key: name,
  isComposing: false,
  keyCode: 13,
  ...extra,
});

describe('inline title keys (TREE-13)', () => {
  it('saves on Enter and cancels on Escape', () => {
    expect(titleKeyAction(key('Enter'))).toBe('save');
    expect(titleKeyAction(key('Escape', { keyCode: 27 }))).toBe('cancel');
    expect(titleKeyAction(key('a', { keyCode: 65 }))).toBeNull();
  });

  it('leaves Enter and Escape to the input method while it is composing', () => {
    expect(titleKeyAction(key('Enter', { isComposing: true }))).toBeNull();
    expect(titleKeyAction(key('Escape', { isComposing: true, keyCode: 27 }))).toBeNull();
    // Safari: the confirming Enter arrives after composition ended, with key code 229.
    expect(titleKeyAction(key('Enter', { keyCode: 229 }))).toBeNull();
  });
});

describe('titles whose save failed (TREE-13)', () => {
  beforeEach(() => useTitleDrafts.setState({ drafts: {} }));

  it('offers the typed title again until it is saved or given up', () => {
    useTitleDrafts.getState().keep('a', 'Old', 'New');
    expect(initialTitle(useTitleDrafts.getState().drafts, 'a', 'Old')).toBe('New');
    expect(initialTitle(useTitleDrafts.getState().drafts, 'b', 'Other')).toBe('Other');
    useTitleDrafts.getState().discard('a');
    expect(initialTitle(useTitleDrafts.getState().drafts, 'a', 'Old')).toBe('Old');
  });

  it('drops a draft once the title has been changed some other way', () => {
    useTitleDrafts.getState().keep('a', 'Old', 'New');
    expect(initialTitle(useTitleDrafts.getState().drafts, 'a', 'Renamed elsewhere')).toBe(
      'Renamed elsewhere',
    );
  });
});

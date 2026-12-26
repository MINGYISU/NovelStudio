import { Extension, type Editor } from '@tiptap/react';
import { Plugin, PluginKey } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';

export const HIGHLIGHT_MS = 10_000;

interface Range {
  from: number;
  to: number;
}

const key = new PluginKey<Range | null>('cliHighlight');

/**
 * The passage a command asked to see (CLI-05): a decoration only, so the text, its notes and its
 * revision are never touched. It goes away by itself, or as soon as the text changes.
 */
export const CliHighlight = Extension.create({
  name: 'cliHighlight',
  addProseMirrorPlugins() {
    return [
      new Plugin<Range | null>({
        key,
        state: {
          init: () => null,
          apply(tr, previous) {
            const next = tr.getMeta(key) as Range | 'clear' | undefined;
            if (next !== undefined) return next === 'clear' ? null : next;
            return tr.docChanged ? null : previous;
          },
        },
        props: {
          decorations(state) {
            const range = key.getState(state);
            if (!range) return DecorationSet.empty;
            return DecorationSet.create(state.doc, [
              Decoration.inline(range.from, range.to, { class: 'cli-highlight' }),
            ]);
          },
        },
      }),
    ];
  },
});

export function showHighlight(editor: Editor, from: number, to: number): void {
  const range = { from, to };
  editor.view.dispatch(editor.state.tr.setMeta(key, range));
  editor.view.dom.querySelector('.cli-highlight')?.scrollIntoView({ block: 'center' });
  setTimeout(() => {
    // A later highlight keeps its own full time.
    if (!editor.isDestroyed && key.getState(editor.state) === range) {
      editor.view.dispatch(editor.state.tr.setMeta(key, 'clear'));
    }
  }, HIGHLIGHT_MS);
}

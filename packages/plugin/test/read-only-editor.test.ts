// @vitest-environment jsdom

import { EditorState } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { afterEach, expect, it } from 'vitest';
import { readOnlyEditor } from '../src/live/read-only.ts';

let file: string | null = 'Books/a.md';
const readOnly = new Set(['Books/a.md']);
const listeners = new Set<() => void>();
let view: EditorView;

function editor(): EditorView {
  const lock = readOnlyEditor({
    fileOf: () => file,
    readOnly: (path) => readOnly.has(path),
    onChange: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  });
  // Obsidian sets contenteditable through its own content attributes.
  const obsidian = EditorView.contentAttributes.of({ contenteditable: 'true' });
  view = new EditorView({ state: EditorState.create({ doc: 'text', extensions: [lock, obsidian] }) });
  return view;
}
const settled = () => new Promise((r) => setTimeout(r, 0));
const state = () => [view.state.readOnly, view.contentDOM.getAttribute('contenteditable')];
const accessChanged = () => {
  for (const listener of listeners) listener();
};

afterEach(() => view.destroy());

it('locks a note that the user can only read, and follows the file and the access', async () => {
  editor();
  await settled();
  expect(state()).toEqual([true, 'false']);
  // Obsidian still shows a change from the sync.
  view.dispatch({ changes: { from: 0, insert: 'new ' } });
  expect(view.state.doc.toString()).toBe('new text');

  file = 'Free.md';
  view.dispatch({ changes: { from: 0, insert: 'x' } });
  await settled();
  expect(state()).toEqual([false, 'true']);

  readOnly.add('Free.md');
  accessChanged();
  expect(state()).toEqual([true, 'false']);
  readOnly.delete('Free.md');
  accessChanged();
  expect(state()).toEqual([false, 'true']);

  view.destroy();
  expect(listeners.size).toBe(0);
});

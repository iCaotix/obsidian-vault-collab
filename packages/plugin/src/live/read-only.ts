import { Compartment, type EditorState, type Extension } from '@codemirror/state';
import { type EditorView, ViewPlugin, type ViewUpdate } from '@codemirror/view';
import { notEditable } from './editor.ts';

// The editor of a note that this user can only read. The access comes from the
// mount, not from the live document. Thus the editor is also locked while the
// note is not live. Obsidian uses the same editor for the next file in its tab.
// Thus the lock follows the file that the editor shows.

export interface ReadOnlyHost {
  fileOf(state: EditorState): string | null;
  readOnly(path: string): boolean;
  /** Calls `listener` when the access to a mount can be different. Returns a function that stops this. */
  onChange(listener: () => void): () => void;
}

const compartment = new Compartment();

export function readOnlyEditor(host: ReadOnlyHost): Extension {
  class Lock {
    private readonly view: EditorView;
    private readonly stop: () => void;
    private path: string | null = null;
    private locked = false;
    private destroyed = false;

    constructor(view: EditorView) {
      this.view = view;
      this.stop = host.onChange(() => this.follow());
      queueMicrotask(() => this.follow());
    }

    update(_update: ViewUpdate): void {
      if (host.fileOf(this.view.state) !== this.path) queueMicrotask(() => this.follow());
    }

    destroy(): void {
      this.destroyed = true;
      this.stop();
    }

    private follow(): void {
      if (this.destroyed) return;
      this.path = host.fileOf(this.view.state);
      const locked = this.path !== null && host.readOnly(this.path);
      if (locked === this.locked) return;
      this.locked = locked;
      this.view.dispatch({ effects: compartment.reconfigure(locked ? notEditable : []) });
    }
  }

  return [compartment.of([]), ViewPlugin.fromClass(Lock)];
}

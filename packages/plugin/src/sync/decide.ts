import { classify, type SyncAction } from '@vault-collab/shared';
import type { FileRules } from './config-folder.ts';

// The decision for one file (docs/design/sync.md, Sync algorithm). The engine
// finds the facts and does the result. It has no exceptions of its own.

export interface FileFacts {
  /** The blobs in the base, on this device and in the working copy. Null if there is no file. */
  base: string | null;
  local: string | null;
  remote: string | null;
  /** The last blob that the note had in common with its live document. */
  liveBase: string | null;
  /** This device never synced the mount. */
  firstSync: boolean;
  /** The user restores the deleted file. */
  restored: boolean;
  /** A .gitignore of the repo ignores the file. */
  gitignored: boolean;
}

/**
 * - `take-vault`: a pull that replaces a different file of a device that joins.
 * - `set-aside`: the remote version, and the local version as a conflict copy that stays here.
 * - `not-sent`: a change in a read-only mount. It stays here.
 * - `untrack`: the file stays here and is not part of the sync any more.
 */
export type Decision = SyncAction | 'take-vault' | 'set-aside' | 'not-sent' | 'untrack';

export function decide(f: FileFacts, rules: FileRules, readOnly: boolean): Decision {
  let action = classify(baseOf(f), f.local, f.remote);
  if (action === 'push-delete' && f.restored) action = 'pull';
  if (rules.conflict === 'local' && f.local && f.remote && (action === 'merge' || action === 'pull'))
    action = 'push-update';
  if (action === 'merge' && f.firstSync && !f.base && rules.firstSync === 'vault') return 'take-vault';
  // As an untracked file in Git: a different user deleted it, and this device changed it.
  if (action === 'push-create' && f.gitignored) return 'untrack';
  if (!readOnly) return action;
  if (action === 'merge') return 'set-aside';
  return action.startsWith('push-') ? 'not-sent' : action;
}

/**
 * The live text that the service wrote after the last sync of this device is not
 * an edit, on either side. Thus it must not have priority over a deletion:
 * - This user renamed or deleted the note immediately after they typed in it
 *   live. The remote side contains the live text.
 * - A different user deleted the note after the live state ended. The disk of
 *   this device contains the live text.
 */
function baseOf({ base, local, remote, liveBase }: FileFacts): string | null {
  const only = local === null ? remote : remote === null ? local : null;
  return only !== null && only === liveBase ? only : base;
}

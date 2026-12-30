import { isInFolder } from '@vault-collab/shared';

// The config folder of Obsidian (docs/design/sync.md, Config folder) syncs with
// the notes, but not by the same rules. All the differences are here.

/** How the sync handles a file, by its location in the vault. */
export interface FileRules {
  /** The two sides changed the file. `local`: this device has priority, and there is never a conflict copy. */
  conflict: 'merge' | 'local';
  /**
   * A device joins the vault with a different file. `vault`: the version of the
   * vault replaces the local version, without a conflict copy.
   */
  firstSync: 'merge' | 'vault';
  /** A pulled file gets the time of its last change, and not the time of the pull. */
  keepsDate: boolean;
  /** The setting "Largest file this device syncs" applies. */
  deviceLimit: boolean;
}

const NOTES: FileRules = { conflict: 'merge', firstSync: 'merge', keepsDate: true, deviceLimit: true };

const SETTINGS: FileRules = {
  conflict: 'merge',
  // Without this rule, all the devices get a conflict copy of each settings file.
  firstSync: 'vault',
  // Obsidian finds a changed settings file by its time.
  keepsDate: false,
  // Without its plugins and settings, the vault does not operate correctly.
  deviceLimit: false,
};

/** The workspace files are different on each device and change with each click. */
const WORKSPACE: FileRules = { ...SETTINGS, conflict: 'local' };

export interface ConfigFolder {
  contains(vaultPath: string): boolean;
  rules(vaultPath: string): FileRules;
  /** By default, they are on the ignore list. */
  workspaceFiles: readonly string[];
}

/** `dir` is usually ".obsidian". */
export function configFolder(dir: string): ConfigFolder {
  const workspaceFiles = [`${dir}/workspace.json`, `${dir}/workspace-mobile.json`];
  const contains = (p: string) => isInFolder(dir, p);
  return {
    contains,
    workspaceFiles,
    rules: (p) => (!contains(p) ? NOTES : workspaceFiles.includes(p) ? WORKSPACE : SETTINGS),
  };
}

import { isInFolder, LIMITS, type SyncLimits, type VaultInfo } from '@vault-collab/shared';
import { configFolder } from './config-folder.ts';
import type { MountContext, Transfer } from './types.ts';

export interface ContextOptions {
  /** Usually ".obsidian". */
  configDir: string;
  /** "<configDir>/plugins/vault-collab". */
  pluginDir: string;
  username: string;
  /** Renames after the last sync, as vault paths. The oldest rename is first. */
  renames: ReadonlyArray<readonly [string, string]>;
  /** The defaults apply if the service does not give its limits. */
  limits?: SyncLimits;
  /** The setting "Largest file this device syncs". There is no limit if this is not set. */
  deviceMaxFileBytes?: number | null;
  live?: (vaultPath: string) => boolean;
  ignored?: (vaultPath: string) => boolean;
  /** The last blob that a note had in common with its live document, at the end of its live state. */
  liveBase?: (vaultPath: string) => string | null;
  progress?: (transfer: Transfer) => void;
  /** Runs before the sync replaces a large file with a new one. The returned function runs after that. */
  replacing?: (vaultPath: string) => () => void;
  /** Above this number of deletions in one sync of a mount, the sync asks. There is no limit if this is not set. */
  maxDeletions?: number;
  /** Deletions that the user approved, as vault paths. */
  approvedDeletion?: (vaultPath: string) => boolean;
  /** Deleted files that the user restores, as vault paths. */
  restoreDeletion?: (vaultPath: string) => boolean;
  /** The folders of the vault that the user shares, without the slash at the end. */
  ownShares?: readonly string[];
}

/**
 * Files that never sync. macOS writes .DS_Store into each folder that it shows.
 * Between Macs, these files only cause binary conflict copies.
 */
const hasGitSegment = (p: string) =>
  p.split('/').some((s) => s.toLowerCase() === '.git') || p === '.DS_Store' || p.endsWith('/.DS_Store');

/** The trash folder of Obsidian. Each device keeps its own trash. */
const TRASH = '.trash';

/**
 * First the root mount, then the share mounts by name. Revoked share mounts are
 * included, because their sync must find the end of the share and remove the
 * files.
 */
export function mountContexts(vault: VaultInfo, opts: ContextOptions): MountContext[] {
  const shares = vault.mounts
    .filter((m) => (m.kind === 'share' || m.kind === 'remote') && m.name)
    .sort((a, b) => a.name!.localeCompare(b.name!));
  const shareFolders = shares.map((m) => m.name!);
  const inShare = (p: string) => shareFolders.some((f) => isInFolder(f, p));
  const ownState = (p: string) => p === `${opts.pluginDir}/data.json` || isInFolder(`${opts.pluginDir}/state`, p);
  const ignored = opts.ignored ?? (() => false);
  const { rules } = configFolder(opts.configDir);
  const service = (opts.limits ?? LIMITS).maxFileBytes;
  const own = Math.min(service, opts.deviceMaxFileBytes ?? Number.POSITIVE_INFINITY);
  const maxFileBytes = (p: string) => (rules(p).deviceLimit ? own : service);

  const deletions = (folder: string, shares: readonly string[]) => ({
    limit: opts.maxDeletions ?? Number.POSITIVE_INFINITY,
    approved: (p: string) => opts.approvedDeletion?.(folder + p) ?? false,
    restore: (p: string) => opts.restoreDeletion?.(folder + p) ?? false,
    shares,
  });
  const common = (id: number) => ({
    id,
    username: opts.username,
    limits: opts.limits ?? { ...LIMITS },
    maxFileBytes,
    incoming: `${opts.pluginDir}/state/incoming/${id}/`,
    progress: opts.progress,
    replacing: opts.replacing,
  });

  const contexts: MountContext[] = [];
  const root = vault.mounts.find((m) => m.kind === 'root');
  if (root) {
    const ownsRename = (a: string, b: string) => !inShare(a) && !inShare(b);
    contexts.push({
      ...common(root.id),
      folder: '',
      readOnly: root.mode === 'ro',
      exclude: (p) => inShare(p) || ownState(p) || isInFolder(TRASH, p) || hasGitSegment(p) || ignored(p),
      rules,
      live: (p) => opts.live?.(p) ?? false,
      liveBase: (p) => opts.liveBase?.(p) ?? null,
      renames: opts.renames.filter(([a, b]) => ownsRename(a, b)),
      ownsRename,
      deletions: deletions(
        '',
        (opts.ownShares ?? []).filter((f) => !inShare(f)).map((f) => `${f}/`),
      ),
    });
  }
  for (const m of shares) {
    const folder = `${m.name}/`;
    const ownsRename = (a: string, b: string) => a.startsWith(folder) && b.startsWith(folder);
    contexts.push({
      ...common(m.id),
      folder,
      readOnly: m.mode === 'ro',
      exclude: (p) => hasGitSegment(p) || ignored(p),
      rules: (p) => rules(folder + p),
      live: (p) => opts.live?.(folder + p) ?? false,
      liveBase: (p) => opts.liveBase?.(folder + p) ?? null,
      renames: opts.renames
        .filter(([a, b]) => ownsRename(a, b))
        .map(([a, b]) => [a.slice(folder.length), b.slice(folder.length)] as const),
      ownsRename,
      // The recipient must not make the full folder empty.
      deletions: deletions(folder, ['']),
    });
  }
  return contexts;
}

/**
 * If a mount did not complete its sync, its renames stay. Thus the next run
 * sends them again as renames, and not as a deletion and a new file.
 *
 * @param pending can be longer than at the start of the run
 * @param synced the number of entries of `pending` that the run received
 * @param unfinished ids of mounts that had an error or are paused
 */
export function renamesToKeep(
  pending: ReadonlyArray<readonly [string, string]>,
  synced: number,
  contexts: readonly MountContext[],
  unfinished: ReadonlySet<number>,
): [string, string][] {
  const open = contexts.filter((c) => unfinished.has(c.id));
  return pending.filter(([a, b], i) => i >= synced || open.some((c) => c.ownsRename(a, b))).map(([a, b]) => [a, b]);
}

/**
 * A second rename of the same file joins the first one (a→b, b→c becomes a→c).
 * If a file gets its first name again, its entry goes away. This also removes
 * the child renames that Obsidian reports before a folder rename that the plugin
 * reverts.
 */
export function recordRename(pending: [string, string][], from: string, to: string): [string, string][] {
  const earlier = pending.findIndex(([, b]) => b === from);
  if (earlier === -1) return [...pending, [from, to]];
  const start = pending[earlier]![0];
  const rest = pending.filter((_, i) => i !== earlier);
  return start === to ? rest : [...rest, [start, to]];
}

import type { RepoManager } from './repos.ts';

// docs/design/api.md, Fetching. A push from a different Git client makes no
// request to the service. Thus the service looks for it, and the devices do not
// have to ask. All the parts with open connections name their repos here.

export interface RepoUser {
  /** The repos that a connected device uses now. */
  repoIds(): Iterable<number>;
}

export interface WatchOptions {
  /** The time between two looks for repos that are due. Each repo has a maximum of one fetch in each fetch interval. */
  pollMs?: number;
}

export class RepoWatch {
  private readonly repos: RepoManager;
  private readonly users: readonly RepoUser[];
  private readonly timer: NodeJS.Timeout;
  /** The start of the last look at each repo. A host with an error also gets only one request in each interval. */
  private readonly looked = new Map<number, number>();
  private readonly running = new Set<number>();

  constructor(repos: RepoManager, users: readonly RepoUser[], options: WatchOptions = {}) {
    this.repos = repos;
    this.users = users;
    this.timer = setInterval(() => this.look(), options.pollMs ?? 15_000);
    this.timer.unref();
  }

  private look(): void {
    try {
      const inUse = new Set(this.users.flatMap((u) => [...u.repoIds()]));
      for (const id of this.looked.keys()) if (!inUse.has(id)) this.looked.delete(id);
      for (const id of inUse) {
        const row = this.repos.row(id);
        if (!row || this.running.has(id) || !this.repos.fetchDue(id, this.looked.get(id))) continue;
        this.looked.set(id, Date.now());
        this.running.add(id);
        // The listeners of the repo tell the devices. The state of the repo shows an error of its host.
        this.repos
          .fresh(row)
          .catch(() => {})
          .finally(() => this.running.delete(id));
      }
    } catch (e) {
      console.error('could not look for pushes from other Git clients:', e);
    }
  }

  close(): void {
    clearInterval(this.timer);
  }
}

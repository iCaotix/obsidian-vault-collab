import { EVENTS_PATH, type EventMessage, type VaultInfo } from '@vault-collab/shared';
import { expect, it } from 'vitest';
import { git } from '../src/git/exec.ts';
import { b64, until, useService } from './service.ts';

// The service looks for pushes from other Git clients while a device is connected
// (docs/design/api.md, Fetching). No device sends a request in these tests.

const s = useService({
  people: ['marcel', 'anna', 'eve'],
  serve: { events: {}, watch: { pollMs: 40 } },
  config: { fetchIntervalMs: 200 },
});

async function connect(who: string) {
  const ws = new WebSocket(`${s.url.replace(/^http/, 'ws')}${EVENTS_PATH}`);
  const heard: EventMessage[] = [];
  ws.addEventListener('message', (m) => heard.push(JSON.parse(String(m.data)) as EventMessage));
  await new Promise((r) => ws.addEventListener('open', r));
  ws.send(JSON.stringify({ token: s.tokens[who] }));
  await until(() => heard.length > 0);
  return { ws, changed: () => heard.filter((m) => m.event === 'changed') };
}

/** A push without a checkout, as from a different Git client. */
async function push(remote: string, path: string): Promise<void> {
  const id = { GIT_AUTHOR_NAME: 'O', GIT_AUTHOR_EMAIL: 'o@x', GIT_COMMITTER_NAME: 'O', GIT_COMMITTER_EMAIL: 'o@x' };
  const env = { ...id, GIT_INDEX_FILE: `${remote}/outside-index` };
  const out = async (args: string[], input?: string) =>
    (await git(args, { cwd: remote, env, input })).stdout.toString().trim();
  await out(['read-tree', 'main']);
  const sha = await out(['hash-object', '-w', '--stdin'], `${path}\n`);
  await out(['update-index', '--add', '--cacheinfo', `100644,${sha},${path}`]);
  const commit = await out(['commit-tree', await out(['write-tree']), '-p', 'main', '-m', 'outside']);
  await out(['update-ref', 'refs/heads/main', commit]);
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

it('tells the connected devices about a push, and only fetches while there are devices', async () => {
  const { remote, repo, mount } = await s.vaultWithRepo('marcel', 'Notes');
  const create = (path: string) => ({ op: 'create', path, content: b64(path) });
  await s.ok('marcel', 'POST', `/mounts/${mount}/changes`, { changes: [create('Trip/Plan.md'), create('Inbox.md')] });
  await s.save('marcel', mount);
  const share = await s.ok<{ id: number }>('marcel', 'POST', '/shares', {
    repo_id: repo.id,
    path: 'Trip',
    recipient: 'anna',
    mode: 'ro',
  });
  const annas = await s.ok<VaultInfo>('anna', 'POST', '/vaults', { name: 'Travel' });
  await s.ok('anna', 'POST', `/shares/${share.id}/mounts`, { vault_id: annas.id, name: 'Trip' });
  const { repos } = s.parts;

  // Nobody is connected, or only a user without access.
  const eve = await connect('eve');
  await sleep(300);
  const last = repos.lastFetchAt(repo.id);
  await sleep(500);
  expect(repos.lastFetchAt(repo.id)).toBe(last);

  const anna = await connect('anna');
  await push(remote, 'Trip/Route.md');
  expect(await until(() => anna.changed().length === 1)).toBe(true);
  const marcel = await connect('marcel');
  await push(remote, 'Private.md');
  expect(await until(() => marcel.changed().length === 1)).toBe(true);
  await sleep(100);
  expect([anna.changed().length, eve.changed().length]).toEqual([1, 0]);
  for (const d of [anna, marcel, eve]) d.ws.close();
});

it('asks a host with an error a maximum of one time in each fetch interval', async () => {
  const { repo } = await s.vaultWithRepo('eve', 'Broken');
  const { repos } = s.parts;
  const fresh = repos.fresh.bind(repos);
  let asked = 0;
  repos.fresh = async (row) => {
    if (row.id !== repo.id) return fresh(row);
    asked++;
    throw new Error('the branch is missing');
  };
  const eve = await connect('eve');
  await sleep(700);
  repos.fresh = fresh;
  eve.ws.close();
  expect(asked).toBeGreaterThanOrEqual(2);
  expect(asked).toBeLessThanOrEqual(5);
});

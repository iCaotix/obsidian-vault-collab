import { describe, expect, it } from 'vitest';
import { configFolder } from '../src/sync/config-folder.ts';
import { decide, type FileFacts } from '../src/sync/decide.ts';

// The table of classify has its tests in the shared package. These are the
// differences for the location of a file, the access and the events around it.

const folder = configFolder('.obsidian');
const NOTE = folder.rules('Notes/a.md');
const SETTINGS = folder.rules('.obsidian/app.json');
const WORKSPACE = folder.rules('.obsidian/workspace.json');

const facts = (f: Partial<FileFacts>): FileFacts => ({
  base: 'old',
  local: 'old',
  remote: 'old',
  liveBase: null,
  firstSync: false,
  restored: false,
  gitignored: false,
  ...f,
});
const changedOnTwoSides = facts({ local: 'mine', remote: 'theirs' });
const joining = facts({ base: null, local: 'mine', remote: 'theirs', firstSync: true });

describe('the rules for a location', () => {
  it('are different only in the config folder', () => {
    expect(NOTE).toEqual({ conflict: 'merge', firstSync: 'merge', keepsDate: true, deviceLimit: true });
    expect(SETTINGS).toEqual({ conflict: 'merge', firstSync: 'vault', keepsDate: false, deviceLimit: false });
    expect(WORKSPACE).toEqual({ ...SETTINGS, conflict: 'local' });
    // A folder with a similar name, and a config folder in a subfolder.
    for (const path of ['.obsidian-backup/app.json', 'Trip/.obsidian/app.json']) expect(folder.rules(path)).toBe(NOTE);
    expect(configFolder('.config').rules('.config/hotkeys.json')).toBe(SETTINGS);
  });
});

describe('the decision for a file', () => {
  it('merges notes, but the settings of a vault replace those of a device that joins', () => {
    expect(decide(changedOnTwoSides, NOTE, false)).toBe('merge');
    expect(decide(changedOnTwoSides, SETTINGS, false)).toBe('merge');
    expect(decide(joining, NOTE, false)).toBe('merge');
    expect(decide(joining, SETTINGS, false)).toBe('take-vault');
    expect(decide({ ...joining, firstSync: false }, SETTINGS, false)).toBe('merge');
  });

  it('keeps the workspace files of this device, but gets those that it does not have', () => {
    for (const f of [changedOnTwoSides, joining, facts({ remote: 'theirs' })])
      expect(decide(f, WORKSPACE, false)).toBe('push-update');
    expect(decide(facts({ base: null, local: null }), WORKSPACE, false)).toBe('pull');
  });

  it('sends nothing from a read-only mount, and keeps the local version of a conflict', () => {
    const sent = [facts({ local: 'mine' }), facts({ local: null }), facts({ base: null, remote: null })];
    expect(sent.map((f) => decide(f, NOTE, false))).toEqual(['push-update', 'push-delete', 'push-create']);
    expect(sent.map((f) => decide(f, NOTE, true))).toEqual(['not-sent', 'not-sent', 'not-sent']);
    expect(decide(changedOnTwoSides, NOTE, true)).toBe('set-aside');
    expect(decide(facts({ remote: 'theirs' }), NOTE, true)).toBe('pull');
    expect(decide(facts({ remote: null }), NOTE, true)).toBe('delete-local');
  });

  it('pulls a deleted file that the user restores', () => {
    expect(decide(facts({ local: null, restored: true }), NOTE, false)).toBe('pull');
  });

  it('leaves an ignored file here when a different user deleted it', () => {
    const edited = facts({ local: 'mine', remote: null, gitignored: true });
    expect([decide(edited, NOTE, false), decide(edited, NOTE, true)]).toEqual(['untrack', 'untrack']);
  });

  it('does not count the live text of a note as an edit against a deletion', () => {
    expect(decide(facts({ local: null, remote: 'live', liveBase: 'live' }), NOTE, false)).toBe('push-delete');
    expect(decide(facts({ local: 'live', remote: null, liveBase: 'live' }), NOTE, false)).toBe('delete-local');
    expect(decide(facts({ local: null, remote: 'edited', liveBase: 'live' }), NOTE, false)).toBe('pull');
  });
});

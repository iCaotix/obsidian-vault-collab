import { configFolder } from './config-folder.ts';

export { type IgnoreMatcher, ignoreMatcher, ignoreProblems } from '@vault-collab/shared';

export const defaultIgnore = (configDir: string): string => configFolder(configDir).workspaceFiles.join('\n');

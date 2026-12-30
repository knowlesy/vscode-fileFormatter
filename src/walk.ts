// Lists the files in a folder, without what Git ignores and what VS Code hides.

import { IgnoreFile, isIgnored, readIgnoreFile } from './ignore';

export interface Entry { name: string; kind: 'file' | 'folder' | 'other' }

export interface Disk {
  list: (folder: string) => Promise<Entry[]>;
  read: (path: string) => Promise<string | undefined>;
}

export interface WalkOptions {
  /** Whether settings hide a path. Gets the names next to it too. */
  hidden: (path: string, siblings: Set<string>) => boolean;
  cancelled: () => boolean;
  maxFiles: number;
  maxEntries: number;
}

export interface Walk { files: string[]; stoppedEarly: boolean }

export const SKIPPED_FOLDERS = new Set(['.git', 'node_modules']);

/** Paths are relative to the workspace folder. `start` is '' or a folder in it, ending with a slash. Links aren't followed. */
export async function walk(disk: Disk, start: string, options: WalkOptions): Promise<Walk> {
  const result: Walk = { files: [], stoppedEarly: false };
  let seen = 0;
  const above = start.split('/').slice(0, -1).map((_, i, parts) => parts.slice(0, i).map(p => `${p}/`).join(''));
  const ignores: IgnoreFile[] = [];
  for (const folder of above) { ignores.push(...await readIgnore(folder)); }
  await visit(start, ignores);
  return result;

  async function readIgnore(folder: string): Promise<IgnoreFile[]> {
    const text = await disk.read(`${folder}.gitignore`);
    return text === undefined ? [] : [readIgnoreFile(folder, text)];
  }

  async function visit(folder: string, inherited: IgnoreFile[]): Promise<void> {
    const entries = (await disk.list(folder)).sort((a, b) => (a.name < b.name ? -1 : 1));
    const siblings = new Set(entries.map(e => e.name));
    const files = siblings.has('.gitignore') ? [...inherited, ...await readIgnore(folder)] : inherited;
    for (const { name, kind } of entries) {
      if (options.cancelled() || result.stoppedEarly) { return; }
      const path = folder + name;
      if (kind === 'other' || (kind === 'folder' && SKIPPED_FOLDERS.has(name))) { continue; }
      if (++seen > options.maxEntries) { result.stoppedEarly = true; return; }
      if (options.hidden(path, siblings) || isIgnored(path, kind === 'folder', files)) { continue; }
      if (kind === 'folder') { await visit(`${path}/`, files); continue; }
      if (result.files.length === options.maxFiles) { result.stoppedEarly = true; return; }
      result.files.push(path);
    }
  }
}

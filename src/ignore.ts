// Reads .gitignore files (https://git-scm.com/docs/gitignore).

import { glob, Matcher } from './glob';

interface IgnoreRule { negate: boolean; foldersOnly: boolean; matches: Matcher }

/** The rules of one .gitignore file, and the folder it is in. The folder is '' at the top, or ends with a slash. */
export interface IgnoreFile { folder: string; rules: IgnoreRule[] }

export const readIgnoreFile = (folder: string, text: string): IgnoreFile => ({ folder, rules: text.replace(/^\ufeff/, '').split(/\r?\n/).flatMap(readRule) });

function readRule(line: string): IgnoreRule[] {
  let pattern = trimSpaces(line);
  if (pattern === '' || pattern.startsWith('#')) { return []; }
  const negate = pattern.startsWith('!');
  if (negate) { pattern = pattern.slice(1); }
  const foldersOnly = pattern.endsWith('/');
  if (foldersOnly) { pattern = pattern.slice(0, -1); }
  const anchored = pattern.includes('/');
  if (pattern.startsWith('/')) { pattern = pattern.slice(1); }
  if (pattern === '') { return []; }
  // Two stars only cross folders when they are a whole part of the path.
  pattern = pattern.split('/').map(part => (part === '**' ? part : part.replace(/\*{2,}/g, '*'))).join('/');
  return [{ negate, foldersOnly, matches: glob(anchored ? pattern : `**/${pattern}`, false) }];
}

/** Git drops spaces at the end of a pattern unless a backslash comes before them. */
function trimSpaces(line: string): string {
  let end = line.length;
  while (end > 0 && line[end - 1] === ' ' && line[end - 2] !== '\\') { end--; }
  return line.slice(0, end);
}

/** Whether Git ignores a path. The files go from the top folder down, and the last rule that matches decides. */
export function isIgnored(path: string, isFolder: boolean, files: IgnoreFile[]): boolean {
  for (const { folder, rules } of [...files].reverse()) {
    if (!path.startsWith(folder)) { continue; }
    const inside = path.slice(folder.length);
    const rule = rules.filter(r => (isFolder || !r.foldersOnly) && r.matches(inside)).pop();
    if (rule) { return !rule.negate; }
  }
  return false;
}

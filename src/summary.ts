// Puts the result of a command into one or two plain sentences.

import { Kept } from './plan';

export interface Changes { trimmed?: number; removed?: number; addedNewline?: boolean; lineEnding?: '\n' | '\r\n'; indented?: number; mixedEndings?: boolean }

const MAX_REASONS = 3;

export const plural = (count: number, one: string, many = `${one}s`): string => `${count.toLocaleString('en')} ${count === 1 ? one : many}`;

/** A name from the disk, made safe to put in a message: VS Code turns [text](command:x) into a link. */
export const plainName = (name: string): string => name.replace(/\]\(/g, '] (');

export function describeChanges(changes: Changes): string {
  const parts = [
    changes.removed && `removed ${plural(changes.removed, 'blank line')}`,
    changes.trimmed && `trimmed ${plural(changes.trimmed, 'line')}`,
    changes.indented && `changed the indentation of ${plural(changes.indented, 'line')}`,
    changes.addedNewline && 'added a line break at the end',
    changes.lineEnding && `changed line endings to ${changes.lineEnding === '\n' ? 'LF' : 'CRLF'}`,
    changes.mixedEndings && 'made the line endings match',
  ].filter((part): part is string => !!part);
  if (!parts.length) { return 'Nothing to change.'; }
  const text = parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}` : parts[0];
  return `${text[0].toUpperCase()}${text.slice(1)}.`;
}

/** Says what was protected, grouped by reason, or '' if nothing was. */
export function describeKept(kept: Kept[]): string {
  const byReason = new Map<string, number[]>();
  for (const { line, reason } of kept) {
    const lines = byReason.get(reason);
    if (lines) { lines.push(line + 1); } else { byReason.set(reason, [line + 1]); }
  }
  if (!byReason.size) { return ''; }
  const groups = [...byReason].map(([reason, lines]) => `${plural(new Set(lines).size, 'line')} ${reason} (${lines.length > 1 ? 'from ' : ''}line ${lines[0]})`);
  const more = groups.length > MAX_REASONS ? ` and ${plural(groups.length - MAX_REASONS, 'other kind')}` : '';
  return `Left alone: ${groups.slice(0, MAX_REASONS).join(', ')}${more}.`;
}

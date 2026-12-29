// The text to write to disk for a tidied file, so that no save step of VS Code or another extension runs.

import { splitLines } from './text';

/** Positions count characters in the text as VS Code holds it. */
export interface Splice { start: number; end: number; text: string }

/**
 * `disk` is the file as read, byte order mark included. `held` is the same file as VS Code holds it.
 * Undefined if the two don't match: the file changed, or VS Code read it in another encoding.
 */
export function rewrite(disk: string, held: string, splices: Splice[], eol: '\n' | '\r\n'): string | undefined {
  const mark = disk.startsWith('\ufeff') ? '\ufeff' : '';
  if (splitLines(disk.slice(mark.length)).join('\n') !== splitLines(held).join('\n')) { return undefined; }
  let text = held;
  for (const splice of [...splices].sort((a, b) => b.start - a.start || b.end - a.end)) { text = text.slice(0, splice.start) + splice.text + text.slice(splice.end); }
  return mark + splitLines(text).join(eol);
}

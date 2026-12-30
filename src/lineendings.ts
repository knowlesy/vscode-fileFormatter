// Decides whether a file's line endings may change.

import { Protection } from './guard';
import { Language, Rules } from './languages';

export type LineEnding = '\n' | '\r\n';

/** Why the line endings can't become `wanted`, or undefined if they can. */
export function lineEndingRefusal(lines: string[], rules: Rules, protection: Protection, wanted: LineEnding): string | undefined {
  if (protection.unsure || rules === 'end' || rules === 'never') { return 'this file has no rules for them'; }
  const only = lines[0].startsWith('#!') ? '\n' : (rules as Language).onlyLineEnding;
  if (only && only !== wanted) { return `this kind of file needs ${only === '\n' ? 'LF' : 'CRLF'}`; }
  return protection.multiline && !rules.anyLineEnding ? 'a multi-line string would change' : undefined;
}

/** True if text uses more than one kind of line ending. VS Code hides this: it makes them match when it opens a file. */
export function hasMixedEndings(text: string): boolean {
  let first = '';
  for (const [ending] of text.matchAll(/\r\n|\r|\n/g)) {
    first ||= ending;
    if (ending !== first) { return true; }
  }
  return false;
}

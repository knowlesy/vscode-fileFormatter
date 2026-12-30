// Keeps the cursor where the user left it while a file is tidied without being asked.

import { Protection } from './guard';
import { isBlank } from './text';

const REASON = 'where the cursor is';

export interface Position { line: number; character: number }
interface TextEdit { range: { start: Position; end: Position }; newText: string }

/** Protects the lines the cursor is on, and the blank lines around it. */
export function keepLines(lines: string[], protection: Protection, rows: number[]): void {
  for (const row of rows) {
    let first = row, last = row;
    if (isBlank(lines[row] ?? '')) {
      while (first > 0 && isBlank(lines[first - 1])) { first--; }
      while (last < lines.length - 1 && isBlank(lines[last + 1])) { last++; }
    }
    for (let i = first; i <= last; i++) { protection.guards[i] = { trailing: REASON, blank: REASON, indent: REASON }; }
    if (last >= lines.length - 1) { protection.end = REASON; }
  }
}

/** Where a position ends up after some edits. */
export function moved(at: Position, edits: TextEdit[]): Position {
  let { line, character } = at;
  for (const { range: { start, end }, newText } of edits) {
    if (end.line > at.line || (end.line === at.line && end.character > at.character)) { continue; }
    line += newText.split('\n').length - 1 - (end.line - start.line);
    if (end.line === at.line) { character += start.character - end.character; }
  }
  return { line, character };
}

// Works out the smallest edits that tidy some lines, and what had to be left alone.

import { Protection } from './guard';
import { isBlank, lineCount, trailingStart } from './text';

export interface Options {
  trimTrailing: boolean;
  /** The most blank lines to keep in a row. Leave out to keep them all. */
  maxBlank?: number;
  /** End the file with exactly one line break. */
  finalNewline: boolean;
}

/** Positions count from 0. The text to put in is either nothing or a line break. */
export interface Edit { startLine: number; startChar: number; endLine: number; endChar: number; text: string }

export interface Kept { line: number; reason: string }

export interface Plan {
  edits: Edit[];
  /** Places that would have changed if they weren't protected. The lines are counted as they are after the edits. */
  kept: Kept[];
  trimmed: number;
  removed: number;
  addedNewline: boolean;
}

/** Lines to work on. The whole file if left out. */
export type LineRange = { first: number; last: number };

export function rowFilter(ranges: LineRange[] | undefined): (row: number) => boolean {
  if (!ranges) { return () => true; }
  const rows = new Set<number>();
  for (const { first, last } of ranges) { for (let row = first; row <= last; row++) { rows.add(row); } }
  return row => rows.has(row);
}

export function plan(lines: string[], protection: Protection | undefined, options: Options, ranges?: LineRange[]): Plan {
  const result: Plan = { edits: [], kept: [], trimmed: 0, removed: 0, addedNewline: false };
  if (protection?.unsure) { return result; }
  const count = lineCount(lines), guards = protection?.guards;
  const selected = rowFilter(ranges);
  const lastFilled = lastFilledLine(lines, count);
  const removed = blankLinesToRemove();

  for (let row = 0; row < count; row++) {
    if (removed.has(row)) {
      const start = row;
      while (removed.has(row + 1)) { row++; }
      result.removed += row - start + 1;
      result.edits.push(row + 1 < lines.length
        ? { startLine: start, startChar: 0, endLine: row + 1, endChar: 0, text: '' }
        : { startLine: start, startChar: 0, endLine: row, endChar: lines[row].length, text: '' });
    } else {
      trim(row);
    }
  }
  if (options.finalNewline && !ranges && count === lines.length && lastFilled === count - 1) { addNewline(); }
  result.kept.sort((a, b) => a.line - b.line);
  let above = 0, next = 0;
  for (const kept of result.kept) {
    for (; next < kept.line; next++) { if (removed.has(next)) { above++; } }
    kept.line -= above;
  }
  return result;

  function trim(row: number): void {
    const end = trailingStart(lines[row]), length = lines[row].length;
    if (!options.trimTrailing || end === length || !selected(row)) { return; }
    const reason = guards?.[row].trailing ?? (isBlank(lines[row]) ? guards?.[row].blank : undefined);
    if (reason) { result.kept.push({ line: row, reason }); return; }
    result.trimmed++;
    result.edits.push({ startLine: row, startChar: end, endLine: row, endChar: length, text: '' });
  }

  function blankLinesToRemove(): Set<number> {
    const rows = new Set<number>();
    for (let row = 0; row < count; row++) {
      if (!isBlank(lines[row])) { continue; }
      const start = row;
      while (row + 1 < count && isBlank(lines[row + 1])) { row++; }
      const atEnd = start > lastFilled && lastFilled >= 0 && options.finalNewline && !ranges;
      const most = atEnd ? 0 : options.maxBlank;
      if (most !== undefined) { chooseFromRun(start, row, most, rows); }
    }
    return rows;
  }

  /** Protected lines split a run into parts, and each part keeps its own share. */
  function chooseFromRun(start: number, end: number, most: number, rows: Set<number>): void {
    let left = most, first = true;
    for (let row = start; row <= end; row++) {
      const guard = guards?.[row];
      if (guard?.blank) {
        if (row - start >= most && selected(row)) { result.kept.push({ line: row, reason: guard.blank }); }
        left = most;
        first = true;
      } else if (!selected(row)) {
        left--;
        first = false;
      } else if (left > 0) {
        left--;
        first = false;
      } else if (first && guard?.gap && end < count - 1) {
        result.kept.push({ line: row, reason: guard.gap });
        first = false;
      } else {
        rows.add(row);
      }
    }
  }

  function addNewline(): void {
    if (protection?.end) { result.kept.push({ line: count - 1, reason: protection.end }); return; }
    const last = result.edits[result.edits.length - 1], line = count - 1, length = lines[line].length;
    result.addedNewline = true;
    // Two edits may not touch, so the line break joins the edit that trimmed this line.
    if (last?.endLine === line && last.endChar === length) { last.text = '\n'; } else {
      result.edits.push({ startLine: line, startChar: length, endLine: line, endChar: length, text: '\n' });
    }
  }
}

function lastFilledLine(lines: string[], count: number): number {
  let row = count - 1;
  while (row >= 0 && isBlank(lines[row])) { row--; }
  return row;
}

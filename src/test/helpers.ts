import { rulesFor } from '../languages';
import { Edit, LineRange, Options, Plan, plan } from '../plan';
import { protect } from '../protect';
import { splitLines } from '../text';

export const TIDY: Options = { trimTrailing: true, maxBlank: 1, finalNewline: true };
export const REMOVE_ALL: Options = { trimTrailing: false, maxBlank: 0, finalNewline: false };

export function planFor(text: string, language: string, options = TIDY, ranges?: LineRange[], name = 'file.txt'): Plan {
  const rules = rulesFor(language, name), lines = splitLines(text);
  if (rules === 'never') { throw new Error('never changed'); }
  return plan(lines, protect(lines, rules), options, ranges);
}

export const run = (text: string, language: string, options = TIDY, ranges?: LineRange[], name?: string): string =>
  applyEdits(splitLines(text), planFor(text, language, options, ranges, name).edits).join('\n');

export function unsure(text: string, language: string): string | undefined {
  const rules = rulesFor(language, 'file.txt');
  return rules === 'never' ? undefined : protect(splitLines(text), rules).unsure;
}

/** Repeatable pseudo-random numbers below n. */
export function random(seed: number): (n: number) => number {
  let s = seed;
  return n => { s = (s * 1103515245 + 12345) % 2147483648; return Math.floor(s / 2147483648 * n); };
}

/** Applies edits to lines, as VS Code does in the extension. */
export function applyEdits(lines: string[], edits: Edit[]): string[] {
  const result: string[] = [];
  let line = 0, char = 0, open = '';
  const copyTo = (toLine: number, toChar: number): void => {
    while (line < toLine) { result.push(open + lines[line].slice(char)); open = ''; line++; char = 0; }
    open += lines[line].slice(char, toChar);
    char = toChar;
  };
  for (const e of edits) {
    if (e.startLine < line || (e.startLine === line && e.startChar < char)) { throw new Error('edits overlap or are out of order'); }
    copyTo(e.startLine, e.startChar);
    const parts = e.text.split('\n');
    for (const part of parts.slice(0, -1)) { result.push(open + part); open = ''; }
    open += parts[parts.length - 1];
    line = e.endLine;
    char = e.endChar;
  }
  copyTo(lines.length - 1, lines[lines.length - 1].length);
  return [...result, open];
}

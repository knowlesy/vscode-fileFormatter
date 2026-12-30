// Converts indentation between tabs and spaces, leaving text that isn't code alone.

import { Protection } from './guard';
import { Edit, Kept, LineRange, rowFilter } from './plan';
import { Rules } from './languages';
import { indentEnd, isBlank } from './text';

export interface IndentPlan { edits: Edit[]; kept: Kept[]; refused?: string }

export function planIndent(
  lines: string[], protection: Protection, rules: Rules, to: 'tabs' | 'spaces', tabSize: number, ranges?: LineRange[],
): IndentPlan {
  const result: IndentPlan = { edits: [], kept: [] };
  const refused = protection.unsure ?? refusal(lines, protection, rules, to, tabSize);
  if (refused) { return { ...result, refused }; }
  const selected = rowFilter(ranges);
  lines.forEach((line, row) => {
    const end = indentEnd(line);
    if (isBlank(line) || !selected(row)) { return; }
    const old = line.slice(0, end), width = columns(old, tabSize);
    const text = to === 'spaces' ? ' '.repeat(width) : '\t'.repeat(Math.floor(width / tabSize)) + ' '.repeat(width % tabSize);
    if (text === old) { return; }
    const reason = protection.guards[row].indent;
    if (reason) { result.kept.push({ line: row, reason }); return; }
    result.edits.push({ startLine: row, startChar: 0, endLine: row, endChar: end, text });
  });
  return result;
}

function refusal(lines: string[], { guards }: Protection, rules: Rules, to: 'tabs' | 'spaces', tabSize: number): string | undefined {
  if (rules === 'never') { return "this kind of file isn't changed"; }
  if (rules === 'end') { return 'this language has no rules yet'; }
  if (rules.indentation !== 'multiples') { return rules.indentation; }
  const uneven = lines.findIndex((line, row) => !isBlank(line) && !guards[row].indent && columns(line.slice(0, indentEnd(line)), tabSize) % tabSize);
  return to === 'tabs' && uneven >= 0 ? `line ${uneven + 1} isn't indented by a multiple of ${tabSize}, so tabs could change its level` : undefined;
}

/** How wide indentation looks with this tab size. */
function columns(indent: string, tabSize: number): number {
  let width = 0;
  for (const char of indent) { width += char === '\t' ? tabSize - (width % tabSize) : 1; }
  return width;
}

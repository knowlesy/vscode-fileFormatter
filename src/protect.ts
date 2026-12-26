// Decides what must stay in a file: the language's own scan, then a few rules that hold for every language.

import { emptyGuards, Guard, Protection, Unsure } from './guard';
import { Rules } from './languages';
import { scanFree } from './linerules';
import { continues } from './syntaxes';
import { isBlank, trailingStart } from './text';

/** Longer lines are nearly always made by a tool, and checking them is slow. */
const MAX_LINE = 20_000;

const COMMENT = /^\s*(\/\/|#|--|\/?\*|;|<!--|<#)/;

/** For a language with no rules, everything stays apart from a missing line break at the end. */
export function protect(lines: string[], rules: Exclude<Rules, 'never'>): Protection {
  if (rules === 'end') {
    const reason = 'in a language without rules';
    return { guards: lines.map(() => ({ trailing: reason, blank: reason, indent: reason })), multiline: true };
  }
  if (rules.scan !== scanFree && lines.some(line => line.length > MAX_LINE)) {
    return { guards: emptyGuards(lines), unsure: `a line is longer than ${MAX_LINE.toLocaleString('en')} characters`, multiline: true };
  }
  let protection: Protection;
  try {
    protection = rules.scan(lines);
  } catch (error) {
    if (!(error instanceof Unsure)) { throw error; }
    return { guards: emptyGuards(lines), unsure: error.message, multiline: true };
  }
  guardContinuations(lines, protection.guards, rules.continuation);
  if (rules.headComments) { guardHeadComments(lines, protection.guards); }
  if (rules.commentGaps) { guardCommentGaps(lines, protection.guards); }
  return protection;
}

/** A space after a backslash is an escaped space, and a blank line after one ends the command. */
function guardContinuations(lines: string[], guards: Guard[], marks: string): void {
  lines.forEach((line, row) => {
    const end = trailingStart(line);
    if (end > 0 && end < line.length && marks.includes(line[end - 1])) { guards[row].trailing ??= 'after an escape character'; }
    if (row > 0 && isBlank(line) && continues(lines[row - 1], marks)) { guards[row].gap ??= 'after a line that carries on'; }
  });
}

/** Keeps comments at the top of the file apart. Some tools read them only until the first blank line. */
function guardHeadComments(lines: string[], guards: Guard[]): void {
  let end = lines.findIndex(line => !isBlank(line) && !COMMENT.test(line));
  if (end < 0) { end = lines.length; }
  if (!lines.slice(0, end).some(line => COMMENT.test(line))) { return; }
  // Python and Ruby read the encoding only from the first two lines, so a comment must not move up to them.
  const encoding = lines.slice(2, end).some(line => /coding[:=]/.test(line));
  for (let row = 0; row < end; row++) {
    if (!isBlank(lines[row])) { continue; }
    guards[row].gap ??= 'between comments at the top';
    if (encoding) { guards[row].blank ??= 'above an encoding comment'; }
  }
}

function guardCommentGaps(lines: string[], guards: Guard[]): void {
  let afterComment = false;
  lines.forEach((line, row) => {
    if (isBlank(line)) {
      if (afterComment) { guards[row].gap ??= 'after a comment'; }
    } else {
      afterComment = (COMMENT.test(line) && !guards[row].indent) || line.trimEnd().endsWith('*/');
    }
  });
}

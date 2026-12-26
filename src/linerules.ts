// Formats where each line stands alone, so a few rules about whole lines are enough.

import { emptyGuards, Protection } from './guard';
import { HEREDOC } from './scanner';
import { indentEnd, isBlank } from './text';

/** Nothing in the file runs over several lines in a way that matters. */
export const scanFree = (lines: string[]): Protection => ({ guards: emptyGuards(lines), multiline: false });

/** Batch files, .ini and .properties: spaces at the end of a line can be part of a value. */
export function scanValues(lines: string[]): Protection {
  const guards = emptyGuards(lines);
  let previous = -1;
  lines.forEach((line, row) => {
    if (isBlank(line)) { return; }
    guards[row].trailing = 'may be part of a value';
    // An indented line may carry on the value above, blank lines included.
    if (indentEnd(line)) { for (let i = previous + 1; i < row; i++) { guards[i].blank = 'may be part of a value'; } }
    previous = row;
  });
  return { guards, multiline: false };
}

export function scanMakefile(lines: string[]): Protection {
  const guards = emptyGuards(lines);
  let depth = 0;
  lines.forEach((line, row) => {
    const inside = depth > 0;
    if (/^ *(override +|export +)*define\b/.test(line)) { depth++; } else if (/^ *endef\b/.test(line)) { depth = Math.max(0, depth - 1); }
    guards[row].indent = 'Make needs its tabs';
    if (inside) { guards[row].trailing = guards[row].blank = 'inside define'; }
    else if (line !== '' && isBlank(line)) { guards[row].trailing = guards[row].blank = 'may be an empty recipe'; }
    else if (line !== '') { guards[row].trailing = 'may be part of a value'; }
  });
  return { guards, multiline: false };
}

/** Dockerfiles: only heredocs hold line breaks. */
export function scanDockerfile(lines: string[]): Protection {
  const guards = emptyGuards(lines);
  // The last line on which each word stands alone, so that a heredoc without an end isn't searched for again and again.
  const lastRows = new Map(lines.map((line, row) => [line.trimStart(), row]));
  let multiline = false;
  for (let row = 0; row < lines.length; row++) {
    if (/^\s*#/.test(lines[row])) { continue; }
    for (const [, tabs, , word] of [...lines[row].matchAll(/(?:^|\s)\d*<<(-?)\s*(["']?)([^\s<"']+)\2(?=\s|$)/g)]) {
      if ((lastRows.get(word) ?? -1) <= row) { continue; }
      const end = lines.findIndex((line, i) => i > row && (tabs ? line.replace(/^\t+/, '') : line) === word);
      if (end < 0) { continue; }
      for (let i = row + 1; i < end; i++) { guards[i] = { trailing: HEREDOC, blank: HEREDOC, indent: HEREDOC }; }
      guards[end].indent = HEREDOC;
      multiline = true;
      row = end;
    }
  }
  return { guards, multiline };
}

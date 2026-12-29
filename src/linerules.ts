// Formats where each line stands alone, so a few rules about whole lines are enough.

import { emptyGuards, Protection, Unsure } from './guard';
import { HEREDOC, STRING } from './scanner';
import { indentEnd, isBlank } from './text';

/** Nothing in the file runs over several lines in a way that matters. */
export const scanFree = (lines: string[]): Protection => ({ guards: emptyGuards(lines), multiline: false });

/** JSON. Azure templates may run a string over several lines, which other JSON never does. */
export function scanJson(lines: string[]): Protection {
  const guards = emptyGuards(lines);
  let inText = false, inComment = false, opened = 0, multiline = false;
  lines.forEach((line, row) => {
    if (inText) { guards[row].indent = guards[row].blank = STRING; }
    for (let col = 0; col < line.length; col++) {
      const char = line[col];
      if (inText) {
        if (char === '\\') { col++; } else if (char === '"') { inText = false; }
      } else if (inComment) {
        if (char === '*' && line[col + 1] === '/') { inComment = false; col++; }
      } else if (char === '"') {
        inText = true;
        opened = row;
      } else if (char === '/' && line[col + 1] === '/') {
        break;
      } else if (char === '/' && line[col + 1] === '*') {
        inComment = true;
        col++;
      }
    }
    if (inText) { guards[row].trailing = STRING; multiline = true; }
  });
  if (inText) { throw new Unsure('a quote never closes', opened); }
  return { guards, multiline };
}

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

/** systemd units: comments may stand between a line that ends in a backslash and the line that carries it on. */
export function scanUnit(lines: string[]): Protection {
  const protection = scanValues(lines);
  let carriesOn = false;
  lines.forEach((line, row) => {
    if (isBlank(line)) {
      if (carriesOn) { protection.guards[row].gap = 'after a line that carries on'; }
      carriesOn = false;
    } else if (!carriesOn || !/^\s*[#;]/.test(line)) {
      carriesOn = line.endsWith('\\');
    }
  });
  return protection;
}

/** .env files: a value in quotes can run over several lines. Programs disagree about spaces after a value, so those stay. */
export function scanEnv(lines: string[]): Protection {
  const guards = emptyGuards(lines);
  let quote = '', opened = 0, multiline = false;
  lines.forEach((line, row) => {
    let col = 0;
    if (quote) {
      guards[row].indent = guards[row].blank = STRING;
    } else {
      if (isBlank(line)) { return; }
      const start = /^\s*(?:export\s+)?[^\s#=:]+\s*[=:]\s*(["'`])/.exec(line);
      guards[row].trailing = 'may be part of a value';
      if (!start) { return; }
      quote = start[1];
      opened = row;
      col = start[0].length;
    }
    const escaped = line.includes(`\\${quote}`, col);
    for (; col < line.length; col++) {
      if (line[col] === '\\') { col++; } else if (line[col] === quote) { quote = ''; return; }
    }
    // Some programs read a backslash before a quote as plain text, so the value may have ended here.
    if (escaped) { throw new Unsure('a backslash before a quote', row); }
    guards[row].trailing = STRING;
    multiline = true;
  });
  if (quote) { throw new Unsure('a quote never closes', opened); }
  return { guards, multiline };
}

/** Apache: each line stands alone, unless the file holds Perl code. */
export function scanApache(lines: string[]): Protection {
  const perl = lines.findIndex(line => /^\s*<Perl\b/i.test(line));
  if (perl >= 0) { throw new Unsure('Perl code', perl); }
  return scanFree(lines);
}

export function scanMakefile(lines: string[]): Protection {
  const guards = emptyGuards(lines);
  let depth = 0;
  lines.forEach((line, row) => {
    const inside = depth > 0;
    if (/^[ \t]*(?:(?:override|export|unexport|private)[ \t]+)*define(?![\w-])/.test(line)) { depth++; } else if (/^ *endef\b/.test(line)) { depth = Math.max(0, depth - 1); }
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
    // Docker takes what is joined to the name, as in <<EOF>file, to be part of the name. A shell wouldn't.
    for (const [, , word] of lines[row].matchAll(/(?:^|\s)\d*<<-?\s*(["']?)([^\s<"'>|&;]+)\1[>|&;]/g)) {
      if ((lastRows.get(word) ?? -1) > row) { throw new Unsure('a heredoc with something joined to its name', row); }
    }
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

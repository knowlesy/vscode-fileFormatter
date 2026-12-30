// Small helpers for lines of text. Only spaces and tabs count as space: a non-breaking space or a form feed is content.

/** Splits text the way VS Code does. */
export const splitLines = (text: string): string[] => text.split(/\r\n|\r|\n/);

export const isSpace = (char: string | undefined): boolean => char === ' ' || char === '\t';

/** Where the spaces at the end of a line start. The line's length if there are none. */
export function trailingStart(line: string): number {
  let end = line.length;
  while (end > 0 && isSpace(line[end - 1])) { end--; }
  return end;
}

/** Where the text of a line starts, after its indentation. */
export function indentEnd(line: string): number {
  let start = 0;
  while (start < line.length && isSpace(line[start])) { start++; }
  return start;
}

export const isBlank = (line: string): boolean => trailingStart(line) === 0;

/** How many of the entries are lines: when text ends with a line break, the last entry is only what follows it. */
export const lineCount = (lines: string[]): number => (lines[lines.length - 1] === '' ? lines.length - 1 : lines.length);

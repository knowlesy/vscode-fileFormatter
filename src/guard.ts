// What must not change in a file, and why. Every reason is written to follow "left alone: ".

export interface Guard {
  /** The spaces at the end of the line stay. */
  trailing?: string;
  /** The line is blank and stays exactly as it is. */
  blank?: string;
  /** The line is blank, and at least one blank line of its run stays. */
  gap?: string;
  /** The indentation stays. */
  indent?: string;
}

export interface Protection {
  /** One entry for each line. */
  guards: Guard[];
  /** The scan couldn't make sense of the file, so nothing in it may change. */
  unsure?: string;
  /** Why no line break may be added at the end of the file. */
  end?: string;
  /** Some text holds line breaks, so changing the kind of line ending could change that text. */
  multiline: boolean;
}

/** Thrown by a scan that can't tell what it is looking at. */
export class Unsure extends Error {
  constructor(what: string, row: number) { super(`${what} (line ${row + 1})`); }
}

export const emptyGuards = (lines: string[]): Guard[] => lines.map(() => ({}));

/** Protects everything between two points: the line breaks, the lines between them and the last line's indentation. */
export function guardSpan(guards: Guard[], from: number, to: number, reason: string): void {
  for (let row = from; row <= to; row++) {
    if (row < to) { guards[row].trailing = reason; }
    if (row > from) { guards[row].indent = reason; }
    if (row > from && row < to) { guards[row].blank = reason; }
  }
}

// Finds characters that can't be seen, or that look like an ordinary space.
// The joiners U+200C and U+200D aren't listed: emoji and several scripts need them.

export interface Hidden { line: number; char: number; name: string; code: string; /** What to put in its place. */ replacement: string }

const NAMES: Record<string, string> = {
  '\u00a0': 'Non-breaking space', '\u061c': 'Arabic letter mark', '\u202f': 'Narrow no-break space', '\u00ad': 'Soft hyphen', '\u200b': 'Zero-width space', '\u200e': 'Left-to-right mark', '\u200f': 'Right-to-left mark',
  '\u2028': 'Line separator', '\u2029': 'Paragraph separator', '\u202a': 'Left-to-right embedding', '\u202b': 'Right-to-left embedding',
  '\u202c': 'End of direction change', '\u202d': 'Left-to-right override', '\u202e': 'Right-to-left override', '\u2060': 'Word joiner',
  '\u2066': 'Left-to-right isolate', '\u2067': 'Right-to-left isolate', '\u2068': 'First strong isolate', '\u2069': 'End of isolate', '\ufeff': 'Byte order mark inside the file',
};
const PATTERN = new RegExp(`[${Object.keys(NAMES).join('')}]`, 'g');

export const MAX_HIDDEN = 1000;

/** The first hidden characters in the text, at most one more than the limit, so a caller can tell there are others. */
export function findHidden(lines: string[], limit = MAX_HIDDEN): Hidden[] {
  const found: Hidden[] = [];
  for (let line = 0; line < lines.length; line++) {
    for (const { 0: text, index } of lines[line].matchAll(PATTERN)) {
      if (found.length > limit) { return found; }
      const code = `U+${text.charCodeAt(0).toString(16).toUpperCase().padStart(4, '0')}`;
      found.push({ line, char: index, name: NAMES[text], code, replacement: text === '\u00a0' || text === '\u202f' ? ' ' : '' });
    }
  }
  return found;
}

/** Whether hidden characters are lit: not at all, in this file only, or in every file. */
export type Shown = 'off' | 'file' | 'always';

/** VS Code has no double-click event, so two clicks this close together count as one. */
export const DOUBLE_CLICK_MS = 500;

/** Tells the second of two quick clicks from a single one. A third click starts again. */
export class DoubleClick {
  private first = -Infinity;
  isSecond(now = Date.now()): boolean {
    const second = now - this.first <= DOUBLE_CLICK_MS;
    this.first = second ? -Infinity : now;
    return second;
  }
}

/** What Show Hidden Characters leads to: it never turns anything off, or one file into every file. */
export const afterShow = (shown: Shown): Shown => (shown === 'off' ? 'file' : shown);

/** What a click on the status bar button leads to. */
export const afterClick = (shown: Shown, second: boolean): Shown => (second ? 'always' : shown === 'off' ? 'file' : 'off');

/** VS Code writes these out as [U+202E] and so on, unless editor.renderControlCharacters is off. */
export const labelledByVsCode = ({ code }: Hidden): boolean => /^U\+(061C|200[EF]|202[A-E]|206[6-9])$/.test(code);

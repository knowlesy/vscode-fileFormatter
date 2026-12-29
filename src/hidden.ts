// Finds characters that can't be seen, or that look like an ordinary space.
// The joiners U+200C and U+200D aren't listed: emoji and several scripts need them.

export interface Hidden { line: number; char: number; name: string; code: string; /** What to put in its place. */ replacement: string }

const NAMES: Record<string, string> = {
  '\u00a0': 'Non-breaking space', '\u00ad': 'Soft hyphen', '\u200b': 'Zero-width space', '\u200e': 'Left-to-right mark', '\u200f': 'Right-to-left mark',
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
      found.push({ line, char: index, name: NAMES[text], code, replacement: text === '\u00a0' ? ' ' : '' });
    }
  }
  return found;
}

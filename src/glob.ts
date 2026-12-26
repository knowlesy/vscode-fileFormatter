// Matches file paths against patterns. Patterns come from files in the folder, so this doesn't build regular
// expressions, which a hostile pattern could make very slow. The time is at most pattern length times path length.

type Token =
  | { kind: 'text'; text: string }
  | { kind: 'any' }
  | { kind: 'set'; not: boolean; ranges: [string, string][] }
  | { kind: 'star' }
  | { kind: 'all' }
  | { kind: 'folders' }
  | { kind: 'number'; from: number; to: number };

export type Matcher = (path: string) => boolean;

const MAX_LENGTH = 1024;
const MAX_ALTERNATIVES = 256;
const NEVER: Matcher = () => false;

/** `*` stays inside a folder, `**` crosses folders, and `{a,b}` offers a choice unless `braces` is off. */
export function glob(pattern: string, braces = true): Matcher {
  if (pattern.length > MAX_LENGTH) { return NEVER; }
  const alternatives = braces ? expand(pattern) : [pattern];
  if (!alternatives) { return NEVER; }
  const compiled = alternatives.map(tokens);
  return path => compiled.some(list => matches(list, path));
}

/** Writes out every choice in braces, or undefined if there are too many. */
function expand(pattern: string): string[] | undefined {
  let done = [''], i = 0;
  while (i < pattern.length) {
    const group = pattern[i] === '{' ? readGroup(pattern, i) : undefined;
    if (!group) {
      const length = pattern[i] === '\\' ? 2 : pattern[i] === '[' ? setLength(pattern, i) || 1 : 1;
      const text = pattern.slice(i, i + length);
      done = done.map(d => d + text);
      i += length;
      continue;
    }
    const choices = group.parts.map(expand);
    if (choices.some(c => !c)) { return undefined; }
    const all = choices.flatMap(c => c!);
    if (all.length * done.length > MAX_ALTERNATIVES) { return undefined; }
    done = done.flatMap(d => all.map(a => d + a));
    i = group.end;
  }
  return done;
}

/** The parts of {a,b}. A group without a comma is plain text, apart from {1..5}. */
function readGroup(pattern: string, start: number): { parts: string[]; end: number } | undefined {
  const parts: string[] = [];
  let depth = 0, from = start + 1;
  for (let i = start; i < pattern.length; i++) {
    if (pattern[i] === '\\') { i++; } else if (pattern[i] === '{') { depth++; }
    else if (pattern[i] === ',' && depth === 1) { parts.push(pattern.slice(from, i)); from = i + 1; }
    else if (pattern[i] === '}' && --depth === 0) { return parts.length ? { parts: [...parts, pattern.slice(from, i)], end: i + 1 } : undefined; }
  }
  return undefined;
}

/** The length of [abc], or 0 if it never closes. */
function setLength(pattern: string, start: number): number {
  const end = pattern.indexOf(']', start + (/^\[[!^]/.test(pattern.slice(start, start + 2)) ? 3 : 2));
  return end < 0 || pattern.slice(start, end).includes('/') ? 0 : end + 1 - start;
}

function tokens(pattern: string): Token[] {
  const list: Token[] = [];
  let i = 0;
  while (i < pattern.length) {
    const char = pattern[i], atStart = i === 0 || pattern[i - 1] === '/';
    const numbers = char === '{' ? /^\{(-?\d{1,9})\.\.(-?\d{1,9})\}/.exec(pattern.slice(i)) : null;
    const set = char === '[' ? setLength(pattern, i) : 0;
    if (atStart && pattern.startsWith('**/', i)) { list.push({ kind: 'folders' }); i += 3; }
    else if (pattern.startsWith('**', i)) { list.push({ kind: 'all' }); i += 2; }
    else if (char === '*') { list.push({ kind: 'star' }); i++; }
    else if (char === '?') { list.push({ kind: 'any' }); i++; }
    else if (numbers) { list.push({ kind: 'number', from: Number(numbers[1]), to: Number(numbers[2]) }); i += numbers[0].length; }
    else if (set) { list.push(readSet(pattern.slice(i + 1, i + set - 1))); i += set; }
    else {
      const escaped = char === '\\' && i + 1 < pattern.length;
      list.push({ kind: 'text', text: escaped ? pattern[i + 1] : char });
      i += escaped ? 2 : 1;
    }
  }
  return list;
}

function readSet(inside: string): Token {
  const not = /^[!^]/.test(inside), chars = not ? inside.slice(1) : inside, ranges: [string, string][] = [];
  for (let i = 0; i < chars.length; i++) {
    const isRange = chars[i + 1] === '-' && i + 2 < chars.length;
    ranges.push([chars[i], isRange ? chars[i + 2] : chars[i]]);
    if (isRange) { i += 2; }
  }
  return { kind: 'set', not, ranges };
}

/** Follows every place in the path that the pattern could have reached, one token at a time. */
function matches(list: Token[], path: string): boolean {
  let places = new Set([0]);
  for (const token of list) {
    const next = new Set<number>();
    if (token.kind === 'star' || token.kind === 'all' || token.kind === 'folders') { spread(token.kind, places, path, next); }
    else { for (const at of places) { step(token, at, path, next); } }
    if (!next.size) { return false; }
    places = next;
  }
  return places.has(path.length);
}

function spread(kind: 'star' | 'all' | 'folders', places: Set<number>, path: string, next: Set<number>): void {
  let open = false;
  for (let at = 0; at <= path.length; at++) {
    if (kind === 'star' && path[at - 1] === '/') { open = false; }
    if (places.has(at)) { open = true; next.add(at); }
    if (open && (kind !== 'folders' || path[at - 1] === '/')) { next.add(at); }
  }
}

function step(token: Exclude<Token, { kind: 'star' | 'all' | 'folders' }>, at: number, path: string, next: Set<number>): void {
  const char = path[at];
  if (token.kind === 'number') {
    const digits = /^-?\d{1,9}/.exec(path.slice(at, at + 10))?.[0] ?? '';
    for (let length = 1; length <= digits.length; length++) {
      const value = Number(digits.slice(0, length));
      if (value >= token.from && value <= token.to) { next.add(at + length); }
    }
  } else if (char !== undefined) {
    const found = token.kind === 'text' ? char === token.text
      : char !== '/' && (token.kind === 'any' || token.ranges.some(([from, to]) => char >= from && char <= to) !== token.not);
    if (found) { next.add(at + 1); }
  }
}

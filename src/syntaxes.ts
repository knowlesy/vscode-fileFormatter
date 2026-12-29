// How each language writes strings and comments. These rules were checked against real parsers. Infrastructure languages are in infra.ts.

import { Element, HEREDOC, Hole, Quote, Scanner, Syntax } from './scanner';
import { trailingStart } from './text';

export const double: Quote = { open: '"', close: '"', escape: '\\' };
export const single: Quote = { open: "'", close: "'", escape: '\\' };
export const long = (quote: Quote): Quote => ({ ...quote, lines: true });
export const braces = (start: string): Hole => ({ start, open: '{', close: '}' });

export const C_COMMENTS = { comments: ['//'], blockComment: ['/*', '*/'] as [string, string] };
export const WORD_BEFORE = /[\p{L}\p{N}_$]/u;
export const hasQuote = (text: string): boolean => /["'`]/.test(text);

// ---- JavaScript and TypeScript

const JS_OPERATOR_WORDS = new Set(['return', 'typeof', 'case', 'in', 'of', 'delete', 'void', 'throw', 'new', 'else', 'do', 'instanceof', 'yield', 'await', 'default', 'extends']);
const JS_TEMPLATE_WORDS = new Set([...JS_OPERATOR_WORDS, 'as', 'is', 'satisfies', 'keyof', 'infer']);

/** True if a slash here starts a regular expression and isn't a division. */
const jsRegexAllowed = (last: string): boolean => JS_OPERATOR_WORDS.has(last) || /^(=>|if\(\)|[(,=:[!&|?{;+\-*%^~<>]?)$/.test(last);

/** The length of the regular expression at the start of the text, or 0. */
export function regexLength(text: string): number {
  let inClass = false;
  for (let i = 1; i < text.length; i++) {
    if (text[i] === '\\') { i++; } else if (text[i] === '[') { inClass = true; } else if (text[i] === ']') { inClass = false; }
    else if (text[i] === '/' && !inClass) { return i + 1; }
  }
  return 0;
}

function jsSpecial(jsx: boolean): (s: Scanner) => boolean {
  return s => {
    const char = s.line[s.col];
    if (s.row === 0 && s.col === 0 && s.at('#!')) { return s.skip(s.line.length); }
    if (char === '/') { return jsSlash(s); }
    if (char === '!' && s.before !== '' && /[\p{L}\p{N}_$)\]]/u.test(s.before)) { return s.skip(1); }
    if (char === '`') {
      const spacedWord = s.before === ' ' && /^[\p{L}\p{N}_$]+$/u.test(s.last) && !JS_TEMPLATE_WORDS.has(s.last);
      const afterTag = s.before === '}';
      if (spacedWord || afterTag) { s.unsure('a backtick that may be plain text'); }
    }
    if (jsx && char === '<') { return jsxStart(s); }
    return false;
  };
}

const NAME_START = /[\p{L}_$>]/u;
const openElement = (s: Scanner): true => { s.stack.push({ kind: 'element', tag: true, closing: false, angles: 0 }); return s.skip(1); };

const closedLater = (s: Scanner, tag: string): boolean => {
  let row = s.row;
  while (row < s.lines.length && !s.lines[row].includes(tag)) { row++; }
  return row < s.lines.length;
};

/** A < where a value may start opens an element. Elsewhere it compares, or starts a type. */
function jsxStart(s: Scanner): boolean {
  if (s.line[s.col + 1] === '/') { s.unsure('a tag that may be plain text'); }
  // A name straight after a < that starts a line is taken for an element too, as in code without semicolons.
  if (!(s.startsLine || s.last === '}' || jsRegexAllowed(s.last)) || !NAME_START.test(s.line[s.col + 1] ?? '')) { return false; }
  // Type parameters, as in <T,>(a: T) => a.
  if (s.match(/<(?:const\s+)?[\p{L}_$][\p{L}\p{N}_$]*\s*(?:,|=|extends\b)/uy)) { return false; }
  const bare = s.match(/<([\p{L}_$][\p{L}\p{N}_$]*)>\s*\(/uy);
  if (bare && !closedLater(s, `</${bare[1]}`)) { return false; }
  return openElement(s);
}

/** Text between tags is plain: only { and < mean anything there, so comment marks and quotes don't. */
function jsxElement(s: Scanner, element: Element): void {
  const char = s.line[s.col];
  if (char === '{') { s.openCode('{', '}', 1); return; }
  if (!element.tag) {
    if (char !== '<') { s.col++; return; }
    if (s.line[s.col + 1] === '/') { element.tag = element.closing = true; s.skip(2); return; }
    if (!NAME_START.test(s.line[s.col + 1] ?? '')) { s.unsure('a < in the text of an element'); }
    openElement(s);
    return;
  }
  const close = (length: number): void => { s.stack.pop(); s.skip(length, '"'); };
  if (s.at('//')) { s.col = s.line.length; } else if (s.at('/*')) { s.stack.push({ kind: 'comment', depth: 1 }); s.skip(2); }
  else if (char === '"' || char === "'") { s.openText({ open: char, close: char, lines: true }); }
  else if (s.at('=>')) { s.skip(2); }
  else if (char === '<') {
    if (/=\s*$/.test(s.line.slice(0, s.col))) { openElement(s); } else { element.angles++; s.col++; }
  } else if (s.at('/>') && !element.angles) { close(2); }
  else if (char === '>') {
    if (element.angles) { element.angles--; s.col++; } else if (element.closing) { close(1); } else { element.tag = false; s.col++; }
  } else { s.col++; }
}

function jsSlash(s: Scanner): boolean {
  const next = s.line[s.col + 1];
  if (next === '/') {
    if (s.before === ':' && s.rest.includes('`')) { s.unsure('a web address or a comment'); }
    return false;
  }
  if (next === '*') { return false; }
  if (jsRegexAllowed(s.last)) { return s.skip(regexLength(s.rest) || s.unsure('a slash that may start a regular expression'), '"'); }
  if (s.last === '}' && s.rest.includes('`')) { s.unsure('a slash that may start a regular expression'); }
  return s.skip(1, '/');
}

const js = (jsx: boolean): Syntax => ({
  ...C_COMMENTS,
  quotes: [{ open: '`', close: '`', lines: true, escape: '\\', holes: [braces('${')], reason: 'inside a template literal' }, double, single],
  special: jsSpecial(jsx),
  element: jsx ? jsxElement : undefined,
});

// ---- C family

function cSpecial(s: Scanner): boolean {
  if (s.startsLine && /^#\s*(error|warning|pragma|region|endregion)\b/.test(s.rest) && !s.rest.includes('/*')) {
    return s.skip(s.line.length);
  }
  const header = s.last === 'include' || s.last === 'import' ? s.match(/<[^>]*>/y) : null;
  if (header) { return s.skip(header[0].length, '>'); }
  const raw = s.match(/(?:u8|u|U|L)?R"([^()\\\s"]{0,16})\(/y);
  if (raw) { return s.openText({ open: '', close: `)${raw[1]}"`, lines: true }, raw[0].length); }
  const digits = s.match(/\d(?:[\w.]|'(?=[\da-fA-F]))*/y);
  return digits ? s.skip(digits[0].length, '0') : false;
}

const C_SHARP_HOLE: Hole = { start: '{', open: '{', close: '}', literal: '{{' };

function csharpSpecial(s: Scanner): boolean {
  if (s.at('#') && s.startsLine) { return s.skip(s.line.length); }
  const raw = s.match(/\$*("{3,})/y);
  if (raw) { return s.openText({ open: '', close: raw[1], lines: true }, raw[0].length); }
  const verbatim = s.match(/(?:\$@|@\$|@)"/y);
  if (verbatim) {
    return s.openText({ open: '', close: '"', lines: true, doubled: true, holes: verbatim[0].includes('$') ? [C_SHARP_HOLE] : [] }, verbatim[0].length);
  }
  return s.at('$"') && s.openText({ ...double, holes: [C_SHARP_HOLE] }, 2);
}

function swiftSpecial(s: Scanner): boolean {
  const raw = s.match(/(#+)("""|")/y);
  if (raw) { return s.openText({ open: '', close: raw[2] + raw[1], lines: raw[2].length === 3 }, raw[0].length); }
  if (s.at('#/')) { s.unsure('a regular expression'); }
  if (s.at('/') && !s.at('//') && !s.at('/*') && hasQuote(s.rest)) { s.unsure('a slash that may start a regular expression'); }
  return false;
}

function rustSpecial(s: Scanner): boolean {
  const raw = s.match(/(?:b|c)?r(#*)"/y);
  if (raw) { return s.openText({ open: '', close: `"${raw[1]}`, lines: true }, raw[0].length); }
  if (!s.at("'")) { return false; }
  const char = s.match(/'(?:\\(?:u\{[^}]*\}|x..|.)|[^\\'])'/uy);
  return s.skip(char ? char[0].length : 1);
}

// ---- Shell

function shellSpecial(s: Scanner): boolean {
  const char = s.line[s.col], top = s.top;
  const frame = top?.kind === 'code' ? top : undefined;
  const inBraces = frame?.close === '}';
  if (char === '\\') { return s.skip(2, 'x'); }
  if (char === '#') {
    if (inBraces || !/^$|[\s;&|()`]/.test(s.before)) { return s.skip(1, '#'); }
    if (s.before === '(' && hasQuote(s.rest)) { s.unsure('a # that may not start a comment'); }
    return s.skip(s.line.length);
  }
  if (s.at("$'")) { return s.openText(long({ ...single, open: "$'" })); }
  if (s.at('$((')) { return s.openCode('(', ')', 3, { depth: 2, arithmetic: true }); }
  if (s.at('((') && !frame?.arithmetic) { return s.openCode('(', ')', 2, { depth: 2, arithmetic: true }); }
  if (s.at('$(')) { return s.openCode('(', ')', 2); }
  if (s.at('${')) { return s.openCode('{', '}', 2); }
  if (char === '$') { return s.skip(/[#?$!@*-]/.test(s.line[s.col + 1] ?? '') ? 2 : 1, 'x'); }
  if (char === '`' && !(frame && frame.close === '`')) { return s.openCode('', '`', 1); }
  if (char === "'" && inBraces && frame.inText) {
    const inside = s.rest.slice(0, Math.max(0, s.rest.indexOf('}')));
    if ((inside.split("'").length - 1) % 2 || inside.includes('"')) { s.unsure('an apostrophe inside ${ }'); }
    return s.skip(inside.lastIndexOf("'") + 1);
  }
  if (frame?.close === ')' && s.match(/case\s/y) && !WORD_BEFORE.test(s.before)) { s.unsure('a case block inside $( )'); }
  if (s.at('<<<')) { return s.skip(3, '<'); }
  return s.at('<<') && shellHeredoc(s, frame?.arithmetic === true || inBraces);
}

function shellHeredoc(s: Scanner, arithmetic: boolean): boolean {
  const found = s.match(/<<(-?)[ \t]*(?:'([^']+)'|"([^"]+)"|\\?([\w.+!@%-]+)(?!["'\\]))/y);
  if (!found) {
    if (!arithmetic) { s.unsure('a heredoc'); }
    return s.skip(2, '<');
  }
  const word = found[2] ?? found[3] ?? found[4];
  const isEnd = (line: string): boolean => (found[1] ? line.replace(/^\t+/, '') : line) === word;
  if (arithmetic) {
    if (s.endsLater(word)) { s.unsure('a heredoc or a shift'); }
    return s.skip(2, '<');
  }
  s.openBlock({ ends: line => (isEnd(line) ? line.length : undefined), reason: HEREDOC });
  return s.skip(found[0].length, 'x');
}

const COMMAND_HOLES: Hole[] = [{ start: '$(', open: '(', close: ')' }, braces('${'), { start: '`', open: '', close: '`' }];

function powershellSpecial(s: Scanner): boolean {
  const char = s.line[s.col];
  if (/[\u2018-\u201e]/.test(char) || s.at('--%')) { s.unsure('curly quotes or --%'); }
  if (char === '`') { return s.skip(2, 'x'); }
  if (char === '#') { return !/^$|[\s;(){}|,&]/.test(s.before) && s.skip(1); }
  const here = s.match(/@(["'])[ \t]*$/y);
  if (!here) { return false; }
  s.openBlock({ ends: line => (line.startsWith(`${here[1]}@`) ? 2 : undefined), reason: 'inside a here-string' });
  return s.skip(here[0].length, '"');
}

// ---- Ruby

const RUBY_OPERATOR_WORDS = new Set(['if', 'elsif', 'unless', 'while', 'until', 'and', 'or', 'not', 'return', 'when', 'case', 'in', 'then', 'do', 'else', 'begin', 'rescue', 'ensure', 'yield']);
const RUBY_HOLE = braces('#{');
const RUBY_PAIRS: Record<string, string> = { '(': ')', '[': ']', '{': '}', '<': '>' };

function rubySpecial(s: Scanner): boolean {
  const char = s.line[s.col], next = s.line[s.col + 1] ?? '';
  const afterValue = (/^[\p{L}\p{N}_$]+[?!]?$/u.test(s.last) && !RUBY_OPERATOR_WORDS.has(s.last)) || /^(if\(\)|[)\]}"])$/.test(s.last);
  const looksLikeArgument = s.before === ' ' && next !== ' ' && next !== '=';
  if (s.col === 0 && s.at('=begin')) {
    s.openBlock({ ends: line => (line.startsWith('=end') ? line.length : undefined) });
    return s.skip(s.line.length);
  }
  if (s.line === '__END__') {
    s.openBlock({ ends: () => undefined, reason: 'after __END__', toEnd: true });
    return s.skip(s.line.length);
  }
  const word = s.match(/[\p{L}_][\p{L}\p{N}_]*[?!]?(?![=~])/uy);
  if (word) { return s.skip(word[0].length, word[0]); }
  if (char === '$' && /[^\w\s]/.test(next)) { return s.skip(2, 'x'); }
  if ((s.last === 'def' || s.last === '.') && /[/%`<]/.test(char)) { return s.skip(1, 'x'); }
  if (char === '?' && !afterValue) {
    const literal = s.match(/\?(?:\\.|\S)(?![\p{L}\p{N}_])/uy);
    return literal ? s.skip(literal[0].length, 'x') : false;
  }
  if (char === '/') {
    if (!afterValue) { return s.openText({ open: '/', close: '/', lines: true, escape: '\\', holes: [RUBY_HOLE] }); }
    if (looksLikeArgument && /["'`#%]|<</.test(s.rest)) { s.unsure('a slash that may start a regular expression'); }
    return s.skip(1, '/');
  }
  if (char === '%') { return rubyPercent(s, afterValue, looksLikeArgument); }
  return s.at('<<') && s.last !== 'class' && rubyHeredoc(s);
}

function rubyPercent(s: Scanner, afterValue: boolean, looksLikeArgument: boolean): boolean {
  const found = s.match(/%([qQwWiIxrs]?)([^\w\s])/y);
  if (!found || (afterValue && !(looksLikeArgument && (found[1] || RUBY_PAIRS[found[2]])))) { return s.skip(1, '%'); }
  if (afterValue && !found[1]) { s.unsure('a % that may start a string'); }
  const close = RUBY_PAIRS[found[2]];
  return s.openText({
    open: found[2], close: close ?? found[2], lines: true, escape: '\\', nested: close !== undefined,
    holes: /[qwis]/.test(found[1]) ? [] : [RUBY_HOLE],
  }, found[0].length);
}

function rubyHeredoc(s: Scanner): boolean {
  const found = s.match(/<<([~-]?)(?:(["'`])([^"'`]+)\2|([\p{L}_][\p{L}\p{N}_]*))/uy);
  if (!found) { return s.skip(2, '<'); }
  const word = found[3] ?? found[4];
  const isEnd = (line: string): boolean => (found[1] ? line.trimStart() : line) === word;
  if (!s.endsLater(word)) { return s.skip(2, '<'); }
  s.openBlock({ ends: line => (isEnd(line) ? line.length : undefined), reason: HEREDOC });
  return s.skip(found[0].length, '"');
}

// ---- SQL

function sqlSpecial(s: Scanner): boolean {
  if (s.match(/[nN]?[qQ]'/y) && !WORD_BEFORE.test(s.before)) { s.unsure("an Oracle q'...' string"); }
  if (s.at('--') && !/^--(\s|-|$)/.test(s.rest) && hasQuote(s.rest)) { s.unsure('a -- that may not start a comment'); }
  if ((s.at('#') || s.at('[')) && hasQuote(s.rest)) { s.unsure('a # or [ that dialects read differently'); }
  const dollar = s.match(/\$(?:[A-Za-z_]\w*)?\$/y);
  return dollar && !WORD_BEFORE.test(s.before) ? s.openText({ open: '', close: dollar[0], lines: true, reason: 'inside a $$ block' }, dollar[0].length) : false;
}

const sqlQuote = (quote: string): Quote => ({ open: quote, close: quote, lines: true, doubled: true, trap: `\\${quote}` });

// ---- The table

const c: Syntax = { ...C_COMMENTS, quotes: [double, single], special: cSpecial };
/** Class names can hold escaped quotes, as in .font-\[\'Name\'\]. */
const cssSpecial = (s: Scanner): boolean => s.at('\\') && s.skip(2, 'x');
const css: Syntax = { blockComment: ['/*', '*/'], quotes: [double, single], special: cssSpecial };
const scss: Syntax = { ...C_COMMENTS, quotes: [double, single], special: cssSpecial };

export const SYNTAXES = {
  js: js(true),
  ts: js(false),
  css,
  scss,
  c,
  csharp: { ...C_COMMENTS, quotes: [double, single], special: csharpSpecial },
  java: { ...C_COMMENTS, quotes: [{ open: '"""', close: '"""', lines: true, escape: '\\', reason: 'inside a text block' }, double, single] },
  swift: {
    ...C_COMMENTS, nestedComments: true, special: swiftSpecial,
    quotes: [{ open: '"""', close: '"""', lines: true, escape: '\\', holes: [{ start: '\\(', open: '(', close: ')' }] },
      { ...double, holes: [{ start: '\\(', open: '(', close: ')' }] }],
  },
  go: { ...C_COMMENTS, quotes: [{ open: '`', close: '`', lines: true, reason: 'inside a raw string' }, double, single] },
  rust: { ...C_COMMENTS, nestedComments: true, quotes: [long(double)], special: rustSpecial },
  python: { comments: ['#'], quotes: [{ open: '"""', close: '"""', lines: true, escape: '\\' }, { open: "'''", close: "'''", lines: true, escape: '\\' }, double, single] },
  ruby: {
    comments: ['#'], special: rubySpecial,
    quotes: [{ ...long(double), holes: [RUBY_HOLE] }, long(single), { open: '`', close: '`', lines: true, escape: '\\', holes: [RUBY_HOLE] }],
  },
  shell: { quotes: [{ ...long(double), holes: COMMAND_HOLES }, { open: "'", close: "'", lines: true }], special: shellSpecial },
  powershell: {
    comments: ['#'], blockComment: ['<#', '#>'], special: powershellSpecial,
    quotes: [{ open: '"', close: '"', lines: true, escape: '`', doubled: true, holes: [{ start: '$(', open: '(', close: ')' }] }, { open: "'", close: "'", lines: true, doubled: true }],
  },
  sql: { comments: ['--'], blockComment: ['/*', '*/'], special: sqlSpecial, quotes: ["'", '"', '`'].map(sqlQuote) },
  toml: {
    comments: ['#'],
    quotes: [{ open: '"""', close: '"""', lines: true, escape: '\\', greedy: true }, { open: "'''", close: "'''", lines: true, greedy: true }, double, { open: "'", close: "'" }],
  },
} satisfies Record<string, Syntax>;

/** True if the line ends with a character that carries it on to the next line. */
export const continues = (line: string, marks: string): boolean => trailingStart(line) === line.length && marks.includes(line[line.length - 1] ?? ' ');

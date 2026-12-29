// How infrastructure and deployment languages write strings and comments, from their own documentation.
// docs/architecture.md says which of them were also checked with the real program.

import { guardSpan, Protection } from './guard';
import { HEREDOC, Hole, Quote, scanCode, Scanner, STRING, Syntax } from './scanner';
import { braces, C_COMMENTS, double, hasQuote, long, regexLength, single, WORD_BEFORE } from './syntaxes';
import { indentEnd, isBlank } from './text';

const DOLLAR_HOLE = braces('${');
const RAW = 'inside a raw string';
const LOOSE_END = 'the end of a heredoc in the middle of a line';

// ---- Terraform, OpenTofu, Packer and other HCL

function hclSpecial(s: Scanner): boolean {
  if (!s.at('<<')) { return false; }
  const word = s.match(/<<-?([\p{L}_][\p{L}\p{N}_-]*)$/uy)?.[1] ?? s.unsure('a heredoc');
  s.openBlock({ ends: line => (line.trim() === word ? line.length : undefined), reason: HEREDOC });
  return s.skip(s.line.length);
}

// ---- Bicep

function bicepSpecial(s: Scanner): boolean {
  const open = s.match(/(\$*)'''/y);
  if (!open) { return false; }
  // An expression in the string needs as many dollar signs as there are in front of it.
  return s.openText({ open: '', close: "'''", lines: true, greedy: true, holes: open[1] ? [braces(`${open[1]}{`)] : [] }, open[0].length);
}

// ---- Groovy, such as Jenkinsfiles and Gradle

const GROOVY_OPERATOR_WORDS = new Set(['return', 'case', 'in', 'assert', 'else', 'instanceof', 'throw']);
const afterOperator = (last: string, words: Set<string>): boolean => words.has(last) || /^(->|if\(\)|[(,=:[!&|?{;+\-*%^~<>]?)$/.test(last);

function groovySpecial(s: Scanner): boolean {
  if (s.row === 0 && s.col === 0 && s.at('#!')) { return s.skip(s.line.length); }
  if (s.at('$/') && !WORD_BEFORE.test(s.before)) { s.unsure('a string that starts with $/'); }
  if (!s.at('/') || s.at('//') || s.at('/*')) { return false; }
  const looksLikeArgument = s.before === ' ' && !/[ =]/.test(s.line[s.col + 1] ?? ' ');
  if (afterOperator(s.last, GROOVY_OPERATOR_WORDS)) {
    // Only a slash can be escaped here. Any other backslash stands for itself.
    const text = s.match(/\/(?:\\\/|\\(?!\/)|[^/\\])*\//y)?.[0];
    if (!text || text.includes('${')) { s.unsure('a slash that may start a string'); }
    return s.skip(text.length, '"');
  }
  if (looksLikeArgument || s.startsLine || (s.last === '}' && hasQuote(s.rest))) { s.unsure('a slash that may start a string'); }
  return s.skip(1, '/');
}

// ---- Puppet

const PUPPET_OPERATOR_WORDS = new Set(['node', 'if', 'elsif', 'unless', 'case', 'and', 'or', 'in']);

function puppetSpecial(s: Scanner): boolean {
  if (s.at('@(')) {
    const word = s.match(/@\([ \t]*("?)([^:/()"]+)\1[ \t]*(?::[^/()]*)?(?:\/[^()]*)?\)/y)?.[2].trim() || s.unsure('a heredoc');
    s.openBlock({
      ends: line => {
        const text = line.trim();
        if (text.replace(/^\|[ \t]*/, '').replace(/^-[ \t]*/, '') === word) { return line.length; }
        if (text.endsWith(word)) { s.unsure(LOOSE_END); }
        return undefined;
      }, reason: HEREDOC,
    });
    return s.skip(s.line.indexOf(')', s.col) + 1 - s.col, '"');
  }
  if (!s.at('/') || s.at('/*')) { return false; }
  if (afterOperator(s.last, PUPPET_OPERATOR_WORDS) || s.last === '}') { return s.skip(regexLength(s.rest) || s.unsure('a slash that may start a regular expression'), '"'); }
  return s.skip(1, '/');
}

// ---- nginx and Caddy. A quote or a # only counts where a word starts.

function nginxSpecial(s: Scanner): boolean {
  if (s.match(/\w+_by_lua_block\b/y)) { s.unsure('a block of Lua code'); }
  if (s.at('\\')) { return s.skip(2, 'x'); }
  const variable = s.match(/\$\{[^}]*\}/y);
  if (variable) { return s.skip(variable[0].length, 'x'); }
  const startsWord = /^[\s;{]?$/.test(s.before) || (s.before === '}' && s.last === '}');
  if (s.at('#') && startsWord) { return s.skip(s.line.length); }
  return !startsWord && /["'#]/.test(s.line[s.col]) && s.skip(1, 'x');
}

function caddySpecial(s: Scanner): boolean {
  if (s.at('\\')) { return s.skip(2, 'x'); }
  // A new word can also start straight after a closing quote.
  const startsWord = /^\s?$/.test(s.before) || (s.last === '"' && /["`]/.test(s.before));
  if (!startsWord) { return /["`#<]/.test(s.line[s.col]) && s.skip(1, 'x'); }
  if (s.at('#')) { return s.skip(s.line.length); }
  const open = s.match(/<<([\w-]+)([ \t]*)$/y);
  if (!open) { return s.at('<<') && s.skip(2, 'x'); }
  // With a space after it this isn't a heredoc, and without the space it would be.
  if (open[2]) { s.unsure('a space after the start of a heredoc'); }
  s.openBlock({
    ends: line => {
      const start = indentEnd(line), end = start + open[1].length;
      if (line.startsWith(open[1], start) && isBlank(line[end] ?? '')) { return end; }
      if (line.includes(open[1])) { s.unsure(LOOSE_END); }
      return undefined;
    }, reason: HEREDOC,
  });
  return s.skip(s.line.length);
}

// ---- Rego, Jsonnet, CUE and Nix

const REGO_HOLE: Hole = { start: '{', open: '{', close: '}', literal: '\\{' };

function regoSpecial(s: Scanner): boolean {
  if (s.at('$"')) { return s.openText({ ...double, holes: [REGO_HOLE] }, 2); }
  return s.at('$`') && s.openText({ open: '', close: '`', lines: true, holes: [REGO_HOLE], reason: RAW }, 2);
}

function jsonnetSpecial(s: Scanner): boolean {
  const verbatim = s.match(/@(["'])/y);
  if (verbatim) { return s.openText({ open: '', close: verbatim[1], lines: true, doubled: true }, 2); }
  if (!s.at('|||')) { return false; }
  if (!s.match(/\|\|\|-?[ \t]*$/y)) { s.unsure('a text block'); }
  // The first line that isn't empty sets the indentation, and the first line without it ends the block.
  let indent = '';
  s.openBlock({
    ends: line => {
      if (line === '') { return undefined; }
      if (!indent && !isBlank(line)) { indent = line.slice(0, indentEnd(line)); }
      if (indent && line.startsWith(indent)) { return undefined; }
      return /^[ \t]*\|\|\|/.exec(line)?.[0].length ?? s.unsure('a text block');
    }, reason: 'inside a text block',
  });
  return s.skip(s.line.length);
}

function cueSpecial(s: Scanner): boolean {
  // Spaces count in an attribute, such as @tag(a).
  const attribute = s.match(/@\w*\(.*$/y)?.[0];
  if (attribute && attribute.split('(').length > attribute.split(')').length) { s.unsure('an attribute that runs over several lines'); }
  const block = s.match(/(#*)("""|''')/y);
  if (block) {
    if (block[0].length < s.rest.length) { s.unsure('text after three quotes'); }
    const close = block[2] + block[1];
    s.openBlock({ ends: line => (line.startsWith(close, indentEnd(line)) ? indentEnd(line) + close.length : undefined), reason: STRING });
    return s.skip(s.line.length);
  }
  const raw = s.match(/(#+)(["'])/y);
  if (!raw) { return false; }
  const hole: Hole = { start: `\\${raw[1]}(`, open: '(', close: ')', literal: `\\${raw[1]}${raw[2]}` };
  return s.openText({ open: '', close: raw[2] + raw[1], holes: [hole] }, raw[0].length);
}

function nixSpecial(s: Scanner): boolean {
  // An apostrophe can be part of a name.
  const name = s.match(/[A-Za-z_][\w'-]*/y);
  return name ? s.skip(name[0].length, name[0]) : false;
}

const NIX_HOLES = ["''\\'", "''\\", "''$", "'''", '$$'].map((literal): Hole => ({ ...DOLLAR_HOLE, literal }));
const CUE_HOLE: Hole = { start: '\\(', open: '(', close: ')' };
const triple = (quote: string, more: Partial<Quote> = {}): Quote => ({ open: quote.repeat(3), close: quote.repeat(3), lines: true, ...more });
const plain = (quote: string): Quote => ({ open: quote, close: quote, lines: true });

export const INFRA = {
  hcl: {
    comments: ['#', '//'], blockComment: ['/*', '*/'], special: hclSpecial,
    quotes: [{ ...double, holes: [{ ...DOLLAR_HOLE, literal: '$${' }, { ...braces('%{'), literal: '%%{' }] }],
  },
  bicep: { ...C_COMMENTS, quotes: [{ ...single, holes: [DOLLAR_HOLE] }], special: bicepSpecial },
  groovy: {
    ...C_COMMENTS, special: groovySpecial,
    quotes: [triple('"', { escape: '\\', holes: [DOLLAR_HOLE] }), triple("'", { escape: '\\' }), { ...double, holes: [DOLLAR_HOLE] }, single],
  },
  puppet: { comments: ['#'], blockComment: ['/*', '*/'], quotes: [{ ...long(double), holes: [DOLLAR_HOLE] }, long(single)], special: puppetSpecial },
  nginx: { quotes: [long(double), long(single)], special: nginxSpecial },
  caddy: { quotes: [long(double), plain('`')], special: caddySpecial },
  /** A quote has to close on its line, so this only finds files that make no sense. */
  haproxy: { comments: ['#'], quotes: [double, { open: "'", close: "'" }], special: s => s.at('\\') && s.skip(2, 'x') },
  rego: { comments: ['#'], quotes: [double, { ...plain('`'), reason: RAW }], special: regoSpecial },
  jsonnet: { comments: ['//', '#'], blockComment: ['/*', '*/'], quotes: [long(double), long(single)], special: jsonnetSpecial },
  cue: { comments: ['//'], quotes: [{ ...double, holes: [CUE_HOLE] }, { ...single, holes: [CUE_HOLE] }], special: cueSpecial },
  nix: {
    comments: ['#'], blockComment: ['/*', '*/'], special: nixSpecial,
    quotes: [{ ...long(double), holes: [{ ...DOLLAR_HOLE, literal: '$$' }] }, { open: "''", close: "''", lines: true, holes: NIX_HOLES }],
  },
} satisfies Record<string, Syntax>;

// ---- Just

const RECIPE = 'inside a recipe';
const NOT_A_RECIPE = /^(?:[^A-Za-z_@]|(?:\w+[ \t]+)?[\w-]+(?:\([^)]*\))?[ \t]*:=|(?:import|mod)[ \t][^:]*$)/;

/** Recipes hold lines for a shell or another program, so they stay as they are. The rest is ordinary code. */
export function scanJust(lines: string[]): Protection {
  const recipe: number[] = [];
  let inRecipe = false;
  const protection = scanCode(lines, {
    comments: ['#'],
    quotes: [triple('"', { escape: '\\' }), triple("'"), triple('`'), long(double), plain("'"), plain('`')],
    special: s => {
      if (s.col === 0 && !s.at('#')) { inRecipe = !NOT_A_RECIPE.test(s.line); }
      if (s.startsLine && s.col > 0 && inRecipe) { recipe.push(s.row); return s.skip(s.line.length); }
      if (s.match(/x?f["']/y) && !WORD_BEFORE.test(s.before)) { s.unsure('an expression inside a string'); }
      return false;
    },
  });
  recipe.forEach((row, i) => {
    const previous = recipe[i - 1] ?? row, together = lines.slice(previous + 1, row).every(isBlank);
    guardSpan(protection.guards, together ? previous : row, row, RECIPE);
    protection.guards[row].trailing = protection.guards[row].indent = RECIPE;
  });
  return { ...protection, multiline: protection.multiline || recipe.length > 0 };
}

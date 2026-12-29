// HTML and XML: finds <pre>, scripts, attribute values and other text where line breaks count.

import { emptyGuards, Guard, guardSpan, Protection, Unsure } from './guard';
import { scanCode, Syntax } from './scanner';
import { SYNTAXES } from './syntaxes';
import { isBlank } from './text';

const HTML_UNSURE: [RegExp, string][] = [
  [/white-space\s*:\s*(?:pre|break)|whitespace-(?:pre|break)/i, 'styles that show spaces as written'],
  [/<%|\{%|<\?/, 'a template'],
];
const RAW = ['pre', 'textarea', 'script', 'style', 'listing', 'xmp', 'plaintext'];
const ATTRIBUTE = 'inside an attribute';

interface Tag { name: string; close: boolean; empty: boolean; text: string; endRow: number }

export function scanMarkup(lines: string[], xml: boolean): Protection {
  const text = lines.join('\n');
  for (const [pattern, what] of xml ? [[/xml:space\s*=\s*["']preserve/, 'xml:space="preserve"'] as const] : HTML_UNSURE) {
    if (pattern.test(text)) { throw new Unsure(what, text.slice(0, text.search(pattern)).split('\n').length - 1); }
  }
  return new MarkupScan(lines, text, xml).run();
}

class MarkupScan {
  private readonly guards: Guard[];
  private at = 0;
  private row = 0;
  private previous?: Tag;
  /** Blank text since the last tag, which comments split up. */
  private blanks: [number, number][] = [];

  constructor(lines: string[], private readonly text: string, private readonly xml: boolean) { this.guards = emptyGuards(lines); }

  run(): Protection {
    while (this.at < this.text.length) {
      const start = this.at, startRow = this.row, open = this.text.indexOf('<', start);
      this.moveTo(open < 0 ? this.text.length : open);
      const tag = open < 0 ? undefined : this.readMarkup();
      if (this.xml) { this.guardXmlText(this.text.slice(start, open < 0 ? undefined : open), startRow, tag); }
      if (tag) { this.previous = tag; this.blanks = []; }
    }
    return { guards: this.guards, multiline: false };
  }

  private moveTo(index: number): void {
    for (let i = this.at; i < index; i++) { if (this.text[i] === '\n') { this.row++; } }
    this.at = index;
  }

  /** Moves past the next closing text. */
  private moveAfter(close: string, what: string, from = this.at): void {
    const index = this.text.indexOf(close, from);
    if (index < 0) { throw new Unsure(`${what} never closes`, this.row); }
    this.moveTo(index + close.length);
  }

  /** In XML, spaces between tags are only layout, unless they are all that a tag holds. Any other text stays. */
  private guardXmlText(text: string, startRow: number, next: Tag | undefined): void {
    const inElement = this.previous && !this.previous.close && !this.previous.empty, onlyValue = inElement && next?.close;
    const span: [number, number] = [startRow, startRow + text.split('\n').length - 1];
    if (inElement) { this.blanks.push(span); }
    // A tag that holds only blank lines and comments keeps the blank lines as its value.
    if (!isBlank(text.replace(/\n/g, '')) || onlyValue) { (onlyValue ? this.blanks : [span]).forEach(([from, to]) => guardSpan(this.guards, from, to, 'inside XML text')); }
  }

  private readMarkup(): Tag | undefined {
    const startRow = this.row, rest = (length: number): string => this.text.slice(this.at, this.at + length);
    if (rest(4) === '<!--') {
      // HTML also reads <!--> and <!---> as whole comments, and ends one with --!>.
      const short = this.xml ? undefined : /^<!---?>/.exec(rest(6))?.[0];
      if (short) { this.moveTo(this.at + short.length); return undefined; }
      const bang = this.xml ? -1 : this.text.indexOf('--!>', this.at + 4), end = this.text.indexOf('-->', this.at + 4);
      this.moveAfter(bang >= 0 && (end < 0 || bang < end) ? '--!>' : '-->', 'a comment', this.at + 4);
      return undefined;
    }
    const special = rest(9) === '<![CDATA[' ? ']]>' : rest(2) === '<?' ? '?>' : rest(2) === '<!' ? '>' : undefined;
    if (special) {
      const end = this.text.indexOf(special, this.at), hasSubset = special === '>' && this.text.slice(this.at, end).includes('[');
      this.moveAfter(hasSubset ? ']>' : special, 'a declaration');
      guardSpan(this.guards, startRow, this.row, special === ']]>' ? 'inside CDATA' : 'inside a declaration');
      return special === ']]>' ? { name: '', close: false, empty: true, text: '', endRow: this.row } : undefined;
    }
    if (!/^<\/?[\p{L}_]/u.test(rest(4))) { this.moveTo(this.at + 1); return undefined; }
    const tag = this.readTag();
    if (!this.xml && !tag.close && RAW.includes(tag.name)) { this.readRaw(tag); }
    return tag;
  }

  private readTag(): Tag {
    const start = this.at;
    let before = '';
    while (this.text[this.at] !== '>') {
      const char = this.text[this.at];
      if (char === undefined) { throw new Unsure('a tag never closes', this.row); }
      if ((char === '"' || char === "'") && before === '=') {
        const row = this.row;
        this.moveAfter(char, 'an attribute', this.at + 1);
        guardSpan(this.guards, row, this.row, ATTRIBUTE);
      } else {
        this.moveTo(this.at + 1);
      }
      if (!/\s/.test(char)) { before = char; }
    }
    this.moveTo(this.at + 1);
    const text = this.text.slice(start, this.at);
    return { name: /^<\/?([^\s/>]*)/.exec(text)![1].toLowerCase(), close: text[1] === '/', empty: text.endsWith('/>'), text, endRow: this.row };
  }

  /** The content of <pre>, <script> and the like, up to the closing tag. */
  private readRaw(tag: Tag): void {
    const startRow = this.row, close = new RegExp(`</${tag.name}(?=[\\s/>])`, 'gi');
    close.lastIndex = this.at;
    const found = close.exec(this.text);
    if (!found) { throw new Unsure(`<${tag.name}> never closes`, this.row); }
    const content = this.text.slice(this.at, found.index).split('\n');
    this.moveTo(found.index);
    if (tag.name === 'style' || (tag.name === 'script' && /\stype\s*=\s*["']?application\/(ld\+)?json/i.test(tag.text))) { return; }
    if (tag.name === 'script' && !/\s(?:type|lang)\s*=\s*(?!["']?(?:module|text\/javascript|application\/javascript|text\/babel)\b)/i.test(tag.text)) {
      this.guardScript(content, startRow, /babel/i.test(tag.text) ? SYNTAXES.js : SYNTAXES.ts);
      return;
    }
    guardSpan(this.guards, startRow, this.row, `inside <${tag.name}>`);
  }

  private guardScript(content: string[], startRow: number, syntax: Syntax): void {
    scanCode(content, syntax, startRow).guards.forEach((guard, i) => Object.assign(this.guards[startRow + i], guard));
  }
}

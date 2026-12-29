// YAML: line breaks count inside block text (| and >), and inside plain or quoted text that runs over several lines.

import { emptyGuards, Guard, Protection, Unsure } from './guard';
import { indentEnd, isBlank, isSpace } from './text';

const BLOCK = 'inside a YAML text block';
const RUN_ON = 'inside YAML text that runs over several lines';
const HEADER = /^[|>][-+1-9]{0,2}[ \t]*(?:[ \t]#.*)?$/;

export const scanYaml = (lines: string[]): Protection => new YamlScan(lines).run();

class YamlScan {
  private readonly guards: Guard[];
  private row = 0;
  /** The column of the key or dash that a value belongs to. Text that carries on is indented further. */
  private parent = -1;
  /** The last line ended in plain text, which the next line may carry on. */
  private plain = false;
  private quote = '';
  /** Open [ and { brackets. */
  private flow = 0;
  private lastFilled = -1;
  private end?: string;

  constructor(private readonly lines: string[]) { this.guards = emptyGuards(lines); }

  run(): Protection {
    for (; this.row < this.lines.length; this.row++) {
      const line = this.lines[this.row];
      if (isBlank(line)) { continue; }
      if (/^\s*(\{\{|\{%)/.test(line)) { this.unsure('a template'); }
      this.guardBlankLinesBefore(line);
      this.readLine(line);
      this.lastFilled = this.row;
    }
    this.row = this.lines.length - 1;
    if (this.quote || this.flow) { this.unsure('a quote or bracket never closes'); }
    return { guards: this.guards, end: this.end, multiline: false };
  }

  private unsure(what: string): never { throw new Unsure(what, this.row); }

  private guardBlankLinesBefore(line: string): void {
    const text = line.slice(indentEnd(line));
    const carriesOn = this.flow
      ? !/[,[{]$/.test(this.lines[this.lastFilled].trimEnd()) && !/^[\]},]/.test(text)
      : this.plain && indentEnd(line) > this.parent && text[0] !== '#';
    if (!this.quote && !carriesOn) { return; }
    for (let i = this.lastFilled + 1; i < this.row; i++) { this.guards[i].blank = RUN_ON; }
  }

  private readLine(line: string): void {
    let col = 0;
    if (this.quote) {
      this.guards[this.row].indent = RUN_ON;
      col = this.closeQuote(line, 0);
      if (this.quote) { return; }
    } else if (this.flow) {
      if (/^\s*["']/.test(line) && !/[,[{:]$/.test(this.lines[this.lastFilled].trimEnd())) { this.unsure('a quote inside plain text'); }
    } else {
      col = indentEnd(line);
      if (line.slice(0, col).includes('\t')) { this.unsure('a tab in the indentation'); }
      if (line[0] === '%' && !this.plain) { return; }
      if (/^(---|\.\.\.)(\s|$)/.test(line)) {
        this.parent = -1;
        this.plain = false;
        col = 3;
      } else if (this.plain && col > this.parent) {
        this.readCarriedOn(line, col);
        return;
      }
    }
    this.plain = false;
    this.readValue(line, col);
  }

  /** A line that carries on plain text from the line before. */
  private readCarriedOn(line: string, col: number): void {
    this.guards[this.row].indent = RUN_ON;
    if (line[col] === '#' || / #/.test(line)) { this.plain = false; }
  }

  private readValue(line: string, start: number): void {
    let col = start;
    while (col < line.length) {
      while (isSpace(line[col])) { col++; }
      const char = line[col], next = line[col + 1];
      if (char === '{' && (next === '{' || next === '%')) { this.unsure('a template'); }
      if (char === undefined || (char === '#' && (col === 0 || isSpace(line[col - 1])))) { return; }
      if (this.flow || char === '[' || char === '{') {
        col = this.readFlow(line, col);
      } else if ((char === '-' || char === '?') && (next === undefined || isSpace(next))) {
        this.parent = col++;
      } else if (char === '&' || char === '!') {
        while (col < line.length && !isSpace(line[col])) { col++; }
      } else if (char === '"' || char === "'") {
        const key = col;
        this.quote = char;
        col = this.closeQuote(line, col + 1);
        if (this.isColon(line, col)) { this.parent = key; col++; }
      } else if (char === ':' && this.isColon(line, col)) {
        col++;
      } else if ((char === '|' || char === '>') && HEADER.test(line.slice(col))) {
        this.readBlock(line.slice(col));
        return;
      } else {
        col = this.readPlain(line, col);
      }
    }
  }

  private isColon(line: string, col: number): boolean { return line[col] === ':' && (line[col + 1] === undefined || isSpace(line[col + 1])); }

  /** Reads plain text up to its end or, if it is a key, up to the colon. */
  private readPlain(line: string, start: number): number {
    for (let col = start; col < line.length; col++) {
      if (this.isColon(line, col)) { this.parent = start; return col + 1; }
      if (line[col] === '#' && isSpace(line[col - 1])) { return line.length; }
    }
    this.plain = true;
    return line.length;
  }

  private readFlow(line: string, start: number): number {
    let fresh = true;
    for (let col = start; col < line.length; col++) {
      const char = line[col];
      if (isSpace(char)) { continue; }
      if (char === '#' && isSpace(line[col - 1])) { return line.length; }
      if (fresh && (char === '"' || char === "'")) {
        this.quote = char;
        col = this.closeQuote(line, col + 1) - 1;
        if (this.quote) { return line.length; }
      } else if (char === '[' || char === '{') {
        if (char === '{' && line[col + 1] === '{') { this.unsure('a template'); }
        this.flow++;
      } else if ((char === ']' || char === '}') && --this.flow === 0) {
        return col + 1;
      }
      fresh = /[[{,:]/.test(char);
    }
    return line.length;
  }

  /** Moves past the closing quote, or to the end of the line if it isn't there. */
  private closeQuote(line: string, start: number): number {
    for (let col = start; col < line.length; col++) {
      if (this.quote === '"' && line[col] === '\\') { col++; continue; }
      if (line[col] !== this.quote) { continue; }
      if (this.quote === "'" && line[col + 1] === "'") { col++; continue; }
      this.quote = '';
      return col + 1;
    }
    this.guards[this.row].trailing = RUN_ON;
    return line.length;
  }

  /** Protects the lines of block text. Blank lines after it only count when the header has a plus. */
  private readBlock(header: string): void {
    const mark = header.split('#')[0], keep = mark.includes('+'), fixed = /\d/.test(mark), first = this.row + 1;
    let last = this.row, indent = 0;
    for (let i = first; i < this.lines.length; i++) {
      const line = this.lines[i];
      if (isBlank(line)) { continue; }
      if (indentEnd(line) <= this.parent || /^(---|\.\.\.)(\s|$)/.test(line)) { break; }
      indent ||= Math.max(1, indentEnd(line));
      last = i;
    }
    let after = last + 1;
    while (after < this.lines.length && isBlank(this.lines[after])) { after++; }
    for (let i = first; i < after; i++) {
      if (i > last && !keep && !fixed && this.lines[i].length <= indent) { continue; }
      this.guards[i] = { trailing: BLOCK, indent: BLOCK, blank: BLOCK };
    }
    if (last === this.lines.length - 1 || (keep && after === this.lines.length)) { this.end = BLOCK; }
    this.row = Math.max(this.row, last);
  }
}

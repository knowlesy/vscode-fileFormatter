// Finds the text in source code that can hold line breaks, such as multi-line strings and heredocs.
// It knows only quotes, comments and brackets. When those don't add up it gives up, and the file is left alone.

import { emptyGuards, Guard, Protection, Unsure } from './guard';
import { indentEnd, isSpace } from './text';

/** Code inside a string, such as ${...}. */
export interface Hole { start: string; open: string; close: string; /** Written like this, it isn't a hole. */ literal?: string }

export interface Quote {
  open: string;
  close: string;
  /** The string may run over several lines. */
  lines?: boolean;
  /** This character makes the next one plain text. */
  escape?: string;
  /** Two closing quotes in a row are one plain quote. */
  doubled?: boolean;
  /** The opening bracket can be nested. */
  nested?: boolean;
  /** Quotes straight after the closing ones belong to the text. */
  greedy?: boolean;
  holes?: Hole[];
  /** Dialects disagree about this, so give up when it appears. */
  trap?: string;
  reason?: string;
}

export interface Syntax {
  comments?: string[];
  blockComment?: [string, string];
  nestedComments?: boolean;
  /** Longest opening first. */
  quotes: Quote[];
  /** Handles what the table can't say. Returns true if it moved forward. */
  special?: (s: Scanner) => boolean;
  /** Called for a string that should have ended on its line. Returns true to carry on as if it had. */
  unterminated?: (swallowed: string) => boolean;
  /** Moves on inside an element, such as <p> in JSX. */
  element?: (s: Scanner, element: Element) => void;
}

/** A JSX element: in one of its tags, or in the text between them. */
export interface Element { kind: 'element'; tag: boolean; closing: boolean; /** Open < inside a tag, for type arguments. */ angles: number }

type Frame =
  | { kind: 'text'; quote: Quote; depth: number; from: number }
  | { kind: 'code'; open: string; close: string; depth: number; arithmetic?: boolean; inText?: boolean }
  | { kind: 'comment'; depth: number }
  | Element;

/** Whole lines that follow this one, up to a closing line. */
export interface Block {
  /** Where scanning goes on in the closing line, or undefined if this isn't it. */
  ends: (line: string) => number | undefined;
  /** Left out for comments, which need no protection. */
  reason?: string;
  /** The block runs to the end of the file. */
  toEnd?: boolean;
}

/** Real files take a few milliseconds. This only stops a file made to be slow. */
const MAX_MS = 2000;

const WORD = /[\p{L}\p{N}_$]+/uy;
export const STRING = 'inside a multi-line string';
export const HEREDOC = 'inside a heredoc';

export class Scanner {
  row = 0;
  col = 0;
  /** The last word or symbol of code, ignoring spaces and comments. A string counts as a quote. */
  last = '';
  /** For each open round bracket, the word before it. */
  readonly brackets: string[] = [];
  readonly stack: Frame[] = [];
  private readonly blocks: Block[] = [];
  private readonly guards: Guard[];
  private multiline = false;
  private end?: string;
  private indent = 0;
  /** The last line on which each text appears. */
  private lastRows?: Map<string, number>;

  constructor(readonly lines: string[], private readonly syntax: Syntax, private readonly firstRow = 0) { this.guards = emptyGuards(lines); }

  get line(): string { return this.lines[this.row]; }
  get rest(): string { return this.line.slice(this.col); }
  get before(): string { return this.line[this.col - 1] ?? ''; }
  get top(): Frame | undefined { return this.stack[this.stack.length - 1]; }

  at(text: string): boolean { return this.line.startsWith(text, this.col); }

  /** Matches a sticky pattern here. */
  match(pattern: RegExp): RegExpExecArray | null {
    pattern.lastIndex = this.col;
    return pattern.exec(this.line);
  }

  skip(length: number, last?: string): true {
    this.col += length;
    if (last !== undefined) { this.last = last; }
    return true;
  }

  openText(quote: Quote, length = quote.open.length): true {
    this.stack.push({ kind: 'text', quote, depth: 1, from: this.col });
    return this.skip(length);
  }

  openCode(open: string, close: string, length: number, more: { depth?: number; arithmetic?: boolean } = {}): true {
    this.stack.push({ kind: 'code', open, close, depth: more.depth ?? 1, arithmetic: more.arithmetic, inText: this.top?.kind === 'text' });
    return this.skip(length, '');
  }

  openBlock(block: Block): void { this.blocks.push(block); }

  unsure(what: string): never { throw new Unsure(what, this.firstRow + this.row); }

  /** True if only spaces come before this point. */
  get startsLine(): boolean { return this.col === this.indent; }

  /** True if a later line holds only this word, which is how a heredoc ends. */
  endsLater(word: string): boolean {
    this.lastRows ??= new Map(this.lines.map((line, row) => [line.trimStart(), row]));
    return (this.lastRows.get(word) ?? -1) > this.row;
  }

  run(): Protection {
    const deadline = Date.now() + MAX_MS;
    for (this.row = 0; this.row < this.lines.length; this.row++) {
      if (Date.now() > deadline) { this.unsure('checking the file took too long'); }
      this.col = 0;
      this.indent = indentEnd(this.line);
      const startsInside = this.reason();
      if (startsInside) {
        this.guards[this.row].indent = startsInside;
        this.guards[this.row].blank = startsInside;
      }
      if (this.blocks.length && !this.blockLine()) { continue; }
      while (this.col < this.line.length) { this.step(); }
      this.endLine();
    }
    this.row = this.lines.length - 1;
    if (this.stack.length || this.blocks.some(b => !b.toEnd)) { this.unsure('a quote, bracket or comment never closes'); }
    return { guards: this.guards, end: this.end, multiline: this.multiline };
  }

  /** Why the text at this point must stay, or undefined in code and comments. */
  private reason(): string | undefined {
    const frame = this.stack.find(f => f.kind === 'text');
    return frame?.kind === 'text' ? frame.quote.reason ?? STRING : undefined;
  }

  /** Handles a line of a heredoc. Returns true if the rest of the line is ordinary code. */
  private blockLine(): boolean {
    const { ends, reason, toEnd } = this.blocks[0], guard = this.guards[this.row], resume = ends(this.line);
    if (reason) {
      guard.indent = reason;
      this.multiline = true;
    }
    if (resume !== undefined) {
      this.blocks.shift();
      this.col = resume;
      return true;
    }
    if (reason) {
      guard.trailing = reason;
      guard.blank = reason;
      if (toEnd) { this.end = reason; }
    }
    return false;
  }

  private endLine(): void {
    const top = this.top;
    if (top?.kind === 'text' && !top.quote.lines) {
      const continued = top.quote.escape !== undefined && this.col > this.line.length;
      if (!continued) {
        if (!this.syntax.unterminated?.(this.line.slice(top.from))) { this.unsure('a quote never closes'); }
        this.stack.pop();
        this.last = '"';
      }
    }
    const reason = this.reason();
    if (reason) {
      this.guards[this.row].trailing = reason;
      this.multiline = true;
    }
  }

  private step(): void {
    const top = this.top;
    if (top?.kind === 'text') { this.stepText(top); } else if (top?.kind === 'comment') { this.stepComment(top); } else if (top?.kind === 'element') { this.syntax.element!(this, top); } else { this.stepCode(top); }
  }

  private stepText(frame: Frame & { kind: 'text' }): void {
    const { quote } = frame;
    if (quote.trap && this.at(quote.trap)) { this.unsure('SQL dialects read a backslash before a quote differently'); }
    for (const hole of quote.holes ?? []) {
      if (hole.literal && this.at(hole.literal)) { this.skip(hole.literal.length); return; }
      if (this.at(hole.start)) { this.openCode(hole.open, hole.close, hole.start.length); return; }
    }
    if (quote.escape && this.line[this.col] === quote.escape) { this.skip(2); return; }
    if (this.at(quote.close)) {
      if (quote.doubled && this.line.startsWith(quote.close, this.col + quote.close.length)) { this.skip(2 * quote.close.length); return; }
      this.skip(quote.close.length);
      if (--frame.depth > 0) { return; }
      if (quote.greedy) { while (this.line[this.col] === quote.close[0]) { this.col++; } }
      this.stack.pop();
      this.last = '"';
      return;
    }
    if (quote.nested && this.at(quote.open)) { frame.depth++; }
    this.col++;
  }

  private stepComment(frame: Frame & { kind: 'comment' }): void {
    const [open, close] = this.syntax.blockComment!;
    if (this.at(close)) {
      this.skip(close.length);
      if (--frame.depth === 0) { this.stack.pop(); }
    } else if (this.syntax.nestedComments && this.at(open)) {
      frame.depth++;
      this.skip(open.length);
    } else {
      this.col++;
    }
  }

  private stepCode(frame: (Frame & { kind: 'code' }) | undefined): void {
    const char = this.line[this.col];
    if (isSpace(char)) { this.col++; return; }
    if (this.syntax.special?.(this)) { return; }
    if (this.syntax.blockComment && this.at(this.syntax.blockComment[0])) {
      this.stack.push({ kind: 'comment', depth: 1 });
      this.skip(this.syntax.blockComment[0].length);
      return;
    }
    if (this.syntax.comments?.some(mark => this.at(mark))) { this.col = this.line.length; return; }
    const quote = this.syntax.quotes.find(q => this.at(q.open));
    if (quote) { this.openText(quote); return; }
    const word = this.match(WORD)?.[0];
    if (word) { this.skip(word.length, word); return; }
    this.symbol(char, frame);
  }

  private symbol(char: string, frame: (Frame & { kind: 'code' }) | undefined): void {
    if (char === '(') { this.brackets.push(this.last); }
    const wordBefore = char === ')' ? this.brackets.pop() : undefined;
    const joined = ['=>', '++', '--'].find(pair => this.at(pair));
    this.skip(joined?.length ?? 1, joined ?? (wordBefore && /^(if|while|for|with)$/.test(wordBefore) ? 'if()' : char));
    if (!frame) { return; }
    if (char === frame.close && --frame.depth === 0) {
      this.stack.pop();
      this.last = char;
    } else if (char === frame.open) {
      frame.depth++;
    }
  }
}

/** `firstRow` is where the lines start in their file, for messages. */
export const scanCode = (lines: string[], syntax: Syntax, firstRow = 0): Protection => new Scanner(lines, syntax, firstRow).run();

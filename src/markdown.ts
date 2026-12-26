// Markdown: blank lines separate paragraphs, two spaces at the end of a line are a line break, and code is kept as written.

import { emptyGuards, Guard, guardSpan, Protection, Unsure } from './guard';
import { indentEnd, isBlank, trailingStart } from './text';

const MARKER = /^([\s>]*)(?:(?:[-*+]|\d{1,9}[.)])(?:[ \t]+|$))+/;
const FENCE = /^(`{3,}(?=[^`]*$)|~{3,})/;
const RAW_HTML = /<(pre|script|style|textarea)(?=[\s>]|$)/i;
const CODE = 'inside a code block';

export function scanMarkdown(lines: string[]): Protection {
  const guards = emptyGuards(lines);
  const start = frontMatterEnd(lines);
  if (start) { guardSpan(guards, 0, start - 1, 'inside the front matter'); }
  const blocks = guardBlocks(lines, guards, start);
  guardInlineHtml(lines, guards);
  guardIndentedCode(lines, guards);
  guardLineBreaks(lines, guards, blocks);
  lines.forEach((line, i) => { if (isBlank(line)) { guards[i].gap = 'between Markdown paragraphs'; } });
  return { guards, multiline: false };
}

/** The number of lines in a --- block at the top of the file. */
function frontMatterEnd(lines: string[]): number {
  if (!/^(---|\+\+\+)[ \t]*$/.test(lines[0])) { return 0; }
  return lines.findIndex((line, i) => i > 0 && line.trimEnd() === lines[0].slice(0, 3)) + 1;
}

/** Protects fenced code and HTML blocks, and gives their lines. */
function guardBlocks(lines: string[], guards: Guard[], start: number): Set<number> {
  const blocks = new Set<number>();
  const protectBlock = (from: number, to: number, reason: string): void => {
    guardSpan(guards, from, to, reason);
    for (let row = from; row <= to; row++) { blocks.add(row); }
  };
  // Where the text of the current list item starts. Anything four further in is indented code.
  let content = 0;
  for (let row = start; row < lines.length; row++) {
    const line = lines[row];
    if (isBlank(line)) { continue; }
    const marker = MARKER.exec(line);
    if (marker) { content = marker[0].length; } else if (indentEnd(line) === 0 && (row === start || isBlank(lines[row - 1]))) { content = 0; }
    const col = marker?.[0].length ?? /^[\s>]*/.exec(line)![0].length;
    if (!marker && !line.includes('>') && col - content >= 4) { continue; }
    const fence = FENCE.exec(line.slice(col));
    if (fence) {
      const end = fenceEnd(lines, row, fence[1], col >= content ? content : 0);
      protectBlock(row, end, CODE);
      row = end;
    } else if (/^ {0,3}<!--/.test(line)) {
      row = endOf(lines, row, line.indexOf('<!--') + 4, /-->/);
    } else if (/^ {0,3}<(pre|script|style|textarea)([\s>]|$)/i.test(line)) {
      const end = endOf(lines, row, 0, /<\/(pre|script|style|textarea)>/i);
      protectBlock(row, end, 'inside an HTML block');
      row = end;
    }
  }
  return blocks;
}

/** The last line of fenced code. In a quote or a list, the code also ends where that does. */
function fenceEnd(lines: string[], start: number, mark: string, content: number): number {
  const quoted = /^\s*>/.test(lines[start]), indent = indentEnd(lines[start]);
  for (let row = start + 1; row < lines.length; row++) {
    const line = lines[row];
    if (quoted ? !/^\s*>/.test(line) : !isBlank(line) && indentEnd(line) < content) { return row - 1; }
    const text = line.replace(quoted ? /^[\s>]+/ : /^\s+/, '').trimEnd();
    if (text.length >= mark.length && text === mark[0].repeat(text.length) && indentEnd(line) - Math.max(content, indent) < 4) { return row; }
  }
  if (quoted || content) { return lines.length - 1; }
  throw new Unsure('a code block never closes', start);
}

/** The line that holds the closing text, or the last line. */
function endOf(lines: string[], start: number, from: number, close: RegExp): number {
  if (close.test(lines[start].slice(from))) { return start; }
  const end = lines.findIndex((line, i) => i > start && close.test(line));
  return end < 0 ? lines.length - 1 : end;
}

/** Protects <pre> and similar that start in the middle of a line. */
function guardInlineHtml(lines: string[], guards: Guard[]): void {
  for (let row = 0; row < lines.length; row++) {
    const found = RAW_HTML.exec(lines[row]);
    if (!found || guards[row].indent) { continue; }
    const end = endOf(lines, row, found.index, new RegExp(`</${found[1]}`, 'i'));
    for (let i = row; i <= end; i++) {
      if (i < end) { guards[i].trailing ??= CODE; }
      if (i > row) { guards[i].indent ??= CODE; guards[i].blank ??= CODE; }
    }
    row = end;
  }
}

/** A line with four spaces or a tab in front may be code. In a list it may not be, but then it only changes less. */
function guardIndentedCode(lines: string[], guards: Guard[]): void {
  const indented = (row: number): boolean => /^[\s>]*(?: {0,3}\t| {4})/.test(lines[row]);
  let previous = -1;
  lines.forEach((line, row) => {
    if (isBlank(line)) { return; }
    if (indented(row)) {
      if (trailingStart(line) < line.length) { guards[row].trailing ??= CODE; }
      if (previous >= 0 && indented(previous)) {
        for (let i = previous + 1; i < row; i++) { guards[i].blank ??= CODE; guards[i].trailing ??= CODE; }
      }
    }
    previous = row;
  });
}

function guardLineBreaks(lines: string[], guards: Guard[], blocks: Set<number>): void {
  let paragraph: number[] = [];
  const endParagraph = (): void => {
    // An odd number of backticks on a line may start inline code that runs on, where a space counts.
    if (paragraph.some(row => (lines[row].split('`').length - 1) % 2)) {
      for (const row of paragraph) { guards[row].trailing ??= 'may be inside inline code'; }
    }
    paragraph = [];
  };
  lines.forEach((line, row) => {
    if (isBlank(line) || blocks.has(row)) { endParagraph(); return; }
    paragraph.push(row);
    if (line.length - trailingStart(line) > 1) { guards[row].trailing ??= 'a Markdown line break'; }
  });
  endParagraph();
}

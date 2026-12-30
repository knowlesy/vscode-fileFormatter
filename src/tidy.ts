// Turns the plans for a document into edits VS Code can apply. Commands, saving and folders all go through here.

import * as vscode from 'vscode';
import { Protection } from './guard';
import { isPatch, Language, Rules, rulesFor } from './languages';
import { lineEndingRefusal } from './lineendings';
import { scanFree } from './linerules';
import { Edit, Kept, LineRange, Options, plan } from './plan';
import { protect } from './protect';
import { Settings } from './settings';
import { Changes } from './summary';
import { textRefusal } from './target';
import { splitLines } from './text';

export interface Inspected { lines: string[]; rules: Language | 'end'; protection: Protection }

export interface Tidied {
  edits: vscode.TextEdit[];
  lineEnding?: vscode.EndOfLine;
  changes: Changes;
  kept: Kept[];
  /** Anything else the user should know, as full sentences. */
  notes: string[];
}

/** Reads a document and works out what is protected, or says why it must be left alone. With `everywhere`, only patches are. */
export function inspect(document: vscode.TextDocument, everywhere = false): Inspected | string {
  const text = document.getText(), lines = splitLines(text), refused = textRefusal(text);
  if (refused) { return refused; }
  const rules: Rules = rulesFor(document.languageId, document.uri.path);
  if (everywhere && !isPatch(document.languageId, document.uri.path)) { return { lines, rules: 'end', protection: scanFree(lines) }; }
  if (rules === 'never') { return 'every space can count in this kind of file'; }
  const protection = protect(lines, rules);
  return protection.unsure ? `it isn't clear which spaces count: ${protection.unsure}` : { lines, rules, protection };
}

export const toTextEdit = (e: Edit): vscode.TextEdit => vscode.TextEdit.replace(new vscode.Range(e.startLine, e.startChar, e.endLine, e.endChar), e.text);

/** Removes spaces and blank lines. */
export function tidyText({ lines, protection }: Inspected, options: Options, ranges?: LineRange[]): Tidied {
  const { edits, kept, trimmed, removed, addedNewline } = plan(lines, protection, options, ranges);
  return { edits: edits.map(toTextEdit), changes: { trimmed, removed, addedNewline }, kept, notes: [] };
}

/** The whole safe set for a file. `mixed` says that the file on disk mixes line endings. */
export function tidyFile(document: vscode.TextDocument, inspected: Inspected, settings: Settings, mixed = false): Tidied {
  const result = tidyText(inspected, settings), { lines, rules, protection } = inspected;
  if (settings.lineEndings === 'keep' || lines.length === 1) { return result; }
  const now = document.eol === vscode.EndOfLine.LF ? '\n' : '\r\n';
  const wanted = settings.lineEndings === 'match' ? now : settings.lineEndings;
  if (wanted === now && !mixed) { return result; }
  const refused = lineEndingRefusal(lines, rules, protection, wanted);
  if (refused) {
    result.notes.push(mixed ? `The file mixes line endings, and VS Code makes them match when it saves, even though ${refused}.` : `Line endings stay the same: ${refused}.`);
  } else if (wanted !== now) {
    result.lineEnding = wanted === '\n' ? vscode.EndOfLine.LF : vscode.EndOfLine.CRLF;
    result.changes.lineEnding = wanted;
  } else {
    result.changes.mixedEndings = true;
    // VS Code already matched them in memory. Writing one line break again marks the file as changed, so that it can be saved.
    if (!result.edits.length) { result.edits.push(vscode.TextEdit.replace(new vscode.Range(0, lines[0].length, 1, 0), '\n')); }
  }
  return result;
}

/** Applies a result to an editor as one undo step. */
export async function applyToEditor(editor: vscode.TextEditor, { edits, lineEnding }: Tidied): Promise<boolean> {
  if (!edits.length && lineEnding === undefined) { return true; }
  return editor.edit(builder => {
    for (const { range, newText } of edits) { builder.replace(range, newText); }
    if (lineEnding !== undefined) { builder.setEndOfLine(lineEnding); }
  });
}

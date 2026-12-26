// The commands that work on the open editor.

import * as vscode from 'vscode';
import { findHidden, Hidden, MAX_HIDDEN } from './hidden';
import { planIndent } from './indent';
import { hasMixedEndings } from './lineendings';
import { LineRange } from './plan';
import { settingsFor, styleFor } from './settings';
import { describeChanges, describeKept, plural } from './summary';
import { MAX_BYTES, refusal } from './target';
import { splitLines } from './text';
import { applyToEditor, inspect, Inspected, Tidied, tidyFile, tidyText, toTextEdit } from './tidy';

const STATUS_MS = 6000;
const EVERYWHERE = 'Remove All Blank Lines, Even Inside Strings';

/** The open text file, or undefined after telling the user why it can't be changed. */
async function currentEditor(): Promise<vscode.TextEditor | undefined> {
  const editor = vscode.window.activeTextEditor;
  const refused = editor && await refusal(editor.document.uri);
  if (editor && !refused) { return editor; }
  void vscode.window.showInformationMessage(refused ? `Nothing was changed, because ${refused}.` : 'Open a text file first.');
  return undefined;
}

/** The selected lines, or undefined to work on the whole file. */
function selectedLines(editor: vscode.TextEditor): LineRange[] | undefined {
  const chosen = editor.selections.filter(s => !s.isEmpty);
  // A selection that ends at the start of a line doesn't include that line.
  return chosen.length ? chosen.map(({ start, end }) => ({ first: start.line, last: end.character === 0 ? end.line - 1 : end.line })) : undefined;
}

/** Short results go in the status bar. Anything left alone is worth a message, and comes first because VS Code cuts long ones off. */
function report(result: Tidied, prefix = '', hint = ''): void {
  const text = [prefix, describeKept(result.kept), describeChanges(result.changes), ...result.notes, hint].filter(Boolean).join(' ');
  if (prefix || hint || result.kept.length || result.notes.length) { void vscode.window.showInformationMessage(text); } else { vscode.window.setStatusBarMessage(`$(check) ${text}`, STATUS_MS); }
}

async function apply(editor: vscode.TextEditor, result: Tidied, prefix?: string, hint?: string): Promise<void> {
  if (await applyToEditor(editor, result)) { report(result, prefix, hint); } else { void vscode.window.showWarningMessage('Nothing was changed: the file is read-only, or it changed in the meantime.'); }
}

/** Inspects the editor's text. Call it just before the edit, so nothing can change in between. */
function inspectEditor(editor: vscode.TextEditor, prefix = '', everywhere = false): Inspected | undefined {
  const inspected = inspect(editor.document, everywhere);
  if (typeof inspected !== 'string') { return inspected; }
  void vscode.window.showInformationMessage(`${prefix} Nothing was tidied, because ${inspected}.`.trim());
  return undefined;
}

export async function tidyCurrent(prefix?: string, wholeFile = false): Promise<void> {
  const editor = await currentEditor();
  if (!editor) { return; }
  const settings = await settingsFor(editor.document), mixed = await isMixedOnDisk(editor.document);
  const inspected = inspectEditor(editor, prefix);
  if (!inspected) { return; }
  const ranges = wholeFile ? undefined : selectedLines(editor);
  await apply(editor, ranges ? tidyText(inspected, settings, ranges) : tidyFile(editor.document, inspected, settings, mixed), prefix);
}

async function isMixedOnDisk({ uri }: vscode.TextDocument): Promise<boolean> {
  if (uri.scheme === 'untitled') { return false; }
  try {
    if ((await vscode.workspace.fs.stat(uri)).size > MAX_BYTES) { return false; }
    return hasMixedEndings(new TextDecoder().decode(await vscode.workspace.fs.readFile(uri)));
  } catch {
    return false;
  }
}

/** Runs the formatter the user has for this language, then tidies. `none` means VS Code has no formatter for it. */
export async function format(none: boolean): Promise<void> {
  const editor = await currentEditor();
  if (!editor) { return; }
  const { document } = editor, before = document.version;
  if (!none) { await vscode.commands.executeCommand('editor.action.formatDocument'); }
  if (vscode.window.activeTextEditor?.document !== document) { return; }
  const language = document.languageId;
  const unchanged = `The formatter changed nothing. The code is already formatted, or VS Code has no formatter for ${language}.`;
  await tidyCurrent(none ? `VS Code has no formatter for ${language}.` : document.version === before ? unchanged : undefined, true);
}

export async function removeBlankLines(most: 'none' | 'setting', everywhere = false): Promise<void> {
  const editor = await currentEditor();
  if (!editor) { return; }
  const { maxBlankLines } = await settingsFor(editor.document);
  const inspected = inspectEditor(editor, '', everywhere);
  if (!inspected) { return; }
  const options = { trimTrailing: false, finalNewline: false, maxBlank: most === 'none' ? 0 : maxBlankLines };
  const result = tidyText(inspected, options, selectedLines(editor));
  await apply(editor, result, undefined, !everywhere && inspected.rules === 'end' ? `To do it anyway, use "${EVERYWHERE}".` : '');
}

export async function convertIndentation(to: 'tabs' | 'spaces'): Promise<void> {
  const editor = await currentEditor();
  if (!editor) { return; }
  const style = await styleFor(editor.document.uri), inspected = inspectEditor(editor);
  if (!inspected) { return; }
  const tabSize = style.tabSize ?? (Number(editor.options.tabSize) || 4);
  const { edits, kept, refused } = planIndent(inspected.lines, inspected.protection, inspected.rules, to, tabSize, selectedLines(editor));
  if (refused) { void vscode.window.showInformationMessage(`The indentation wasn't changed: ${refused}.`); return; }
  await apply(editor, { edits: edits.map(toTextEdit), changes: { indented: edits.length }, kept, notes: [] });
  editor.options = { insertSpaces: to === 'spaces', tabSize };
}

/** Lists characters that can't be seen, and removes the ones the user ticks. */
export async function findHiddenCharacters(): Promise<void> {
  const editor = await currentEditor();
  if (!editor) { return; }
  const { document } = editor, version = document.version;
  const found = findHidden(splitLines(document.getText()));
  if (!found.length) { void vscode.window.showInformationMessage('No hidden characters found.'); return; }
  const chosen = await pickHidden(editor, found);
  if (!chosen?.length) { return; }
  if (document.version !== version) { void vscode.window.showWarningMessage('Nothing was removed: the file changed in the meantime.'); return; }
  const done = await editor.edit(builder => {
    for (const { line, char, replacement } of chosen) { builder.replace(new vscode.Range(line, char, line, char + 1), replacement); }
  });
  if (done) { vscode.window.setStatusBarMessage(`$(check) Removed ${plural(chosen.length, 'hidden character')}.`, STATUS_MS); } else { void vscode.window.showWarningMessage('Nothing was removed: the file is read-only.'); }
}

function pickHidden(editor: vscode.TextEditor, found: Hidden[]): Promise<Hidden[] | undefined> {
  const pick = vscode.window.createQuickPick<vscode.QuickPickItem & { hidden: Hidden }>();
  const total = found.length > MAX_HIDDEN ? `the first ${plural(MAX_HIDDEN, 'hidden character')}` : plural(found.length, 'hidden character');
  pick.title = `Found ${total}`;
  pick.placeholder = 'Tick the ones to remove. Some may be there for a reason.';
  pick.canSelectMany = true;
  pick.items = found.slice(0, MAX_HIDDEN).map(hidden => ({
    hidden, label: `Line ${hidden.line + 1}, column ${hidden.char + 1}`, description: `${hidden.name} (${hidden.code})${hidden.replacement ? ', becomes a space' : ''}`,
  }));
  return new Promise(resolve => {
    pick.onDidChangeActive(([item]) => {
      if (!item) { return; }
      const { line, char } = item.hidden, range = new vscode.Range(line, char, line, char + 1);
      editor.selection = new vscode.Selection(range.start, range.end);
      editor.revealRange(range, vscode.TextEditorRevealType.InCenterIfOutsideViewport);
    });
    pick.onDidAccept(() => { resolve(pick.selectedItems.map(item => item.hidden)); pick.hide(); });
    pick.onDidHide(() => { resolve(undefined); pick.dispose(); });
    pick.show();
  });
}

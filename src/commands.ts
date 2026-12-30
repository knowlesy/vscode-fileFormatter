// The commands that work on the open editor.

import * as vscode from 'vscode';
import { planIndent } from './indent';
import { hasMixedEndings } from './lineendings';
import { LineRange } from './plan';
import { settingsFor, styleFor } from './settings';
import { describeChanges, describeKept } from './summary';
import { MAX_BYTES, refusal } from './target';
import { applyToEditor, inspect, Inspected, Tidied, tidyFile, tidyText, toTextEdit } from './tidy';

const STATUS_MS = 6000;
const FORMATTED = 'Formatted the code.';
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
function report(result: Tidied, formatter = '', hint = ''): void {
  const changes = describeChanges(result.changes).replace('Nothing to', formatter === FORMATTED ? 'Nothing else to' : 'Nothing to');
  const important = [describeKept(result.kept), ...result.notes, hint].filter(Boolean);
  if (!important.length) { showQuietly(`${formatter} ${changes}`.trim()); return; }
  void vscode.window.showInformationMessage([important[0], changes, ...important.slice(1)].join(' '));
  if (formatter) { showQuietly(formatter); }
}

const showQuietly = (text: string): void => { vscode.window.setStatusBarMessage(`$(check) ${text}`, STATUS_MS); };

/** The editor showing this document, if it is the one in front. */
const inFront = (document: vscode.TextDocument): vscode.TextEditor | undefined => (vscode.window.activeTextEditor?.document === document ? vscode.window.activeTextEditor : undefined);

const refusedEdit = (): void => { void vscode.window.showWarningMessage('Nothing was changed: the file is read-only, or it changed in the meantime.'); };

async function apply(editor: vscode.TextEditor, result: Tidied, formatter?: string, hint?: string): Promise<void> {
  if (await applyToEditor(editor, result)) { report(result, formatter, hint); } else { refusedEdit(); }
}

/** For a file the user has moved away from. It is changed where it is, without being shown. */
async function applyHidden(document: vscode.TextDocument, { edits, lineEnding }: Tidied): Promise<boolean> {
  if (!edits.length && lineEnding === undefined) { return true; }
  const edit = new vscode.WorkspaceEdit();
  edit.set(document.uri, lineEnding === undefined ? edits : [...edits, vscode.TextEdit.setEndOfLine(lineEnding)]);
  return vscode.workspace.applyEdit(edit);
}

/** Inspects the text. Call it just before the edit, so nothing can change in between. */
function inspectText(document: vscode.TextDocument, everywhere = false, before = ''): Inspected | undefined {
  const inspected = inspect(document, everywhere);
  if (typeof inspected !== 'string') { return inspected; }
  void vscode.window.showInformationMessage(`${before} Nothing was tidied, because ${inspected}.`.trim());
  return undefined;
}

const MOVED_ON = "The file couldn't be shown again for the formatter, so nothing was changed.";

/** Runs the formatter the user has for this language, then tidies. A file that can't be tidied isn't formatted either. */
export async function tidyCurrent(): Promise<void> {
  const editor = await currentEditor();
  if (!editor) { return; }
  const { document } = editor, settings = await settingsFor(document), mixed = await isMixedOnDisk(document);
  if (!inspectText(document)) { return; }
  const chosen = selectedLines(editor), lineCount = document.lineCount;
  const formatter = await (chosen ? formatLines(editor, chosen) : runFormatter(document));
  if (formatter === undefined) { void vscode.window.showInformationMessage(MOVED_ON); return; }
  const inspected = inspectText(document, false, formatter);
  if (!inspected) { return; }
  const front = inFront(document);
  const ranges = chosen && linesAfter(front ?? editor, chosen, document.lineCount - lineCount);
  const result = ranges ? tidyText(inspected, settings, ranges) : tidyFile(document, inspected, settings, mixed);
  if (front) { await apply(front, result, formatter); } else if (await applyHidden(document, result)) { report(result, formatter); } else { refusedEdit(); }
}

/** The chosen lines, after a formatter made the file longer or shorter inside them. */
function linesAfter(editor: vscode.TextEditor, chosen: LineRange[], added: number): LineRange[] {
  if (!added) { return chosen; }
  return chosen.length === 1 ? [{ first: chosen[0].first, last: chosen[0].last + added }] : selectedLines(editor) ?? [];
}

/** Selects whole lines first, because some formatters also change the line a selection only just touches. */
async function formatLines(editor: vscode.TextEditor, chosen: LineRange[]): Promise<string | undefined> {
  const before = editor.selections, { document } = editor, { version } = document;
  editor.selections = chosen.map(({ first, last }) => new vscode.Selection(first, 0, last, document.lineAt(last).text.length));
  const result = await runFormatter(document, true);
  if (document.version === version) { editor.selections = before; }
  return result;
}

const isPreview = ({ uri }: vscode.TextDocument): boolean => vscode.window.tabGroups.all.flatMap(group => group.tabs)
  .some(tab => tab.isPreview && tab.input instanceof vscode.TabInputText && tab.input.uri.toString() === uri.toString());

/**
 * Shows the file again, also when it seems to be in front already: a tab that is just being shown isn't known here yet.
 * A diff or another special editor that is in front is left as it is.
 */
async function bringToFront(document: vscode.TextDocument): Promise<boolean> {
  const front = inFront(document), tab = vscode.window.tabGroups.activeTabGroup.activeTab;
  if (front && !(tab?.input instanceof vscode.TabInputText)) { return true; }
  const column = front?.viewColumn ?? vscode.window.visibleTextEditors.find(e => e.document === document)?.viewColumn;
  try { await vscode.window.showTextDocument(document, { viewColumn: column, preview: isPreview(document) }); } catch { return false; }
  return !!inFront(document);
}

/** Runs the formatter VS Code uses for this language, and says what came of it. VS Code doesn't tell an extension whether there is one, or that it failed. */
async function runFormatter(document: vscode.TextDocument, selection = false): Promise<string | undefined> {
  const before = document.version;
  // VS Code formats whatever is in front. Another tab may have been shown meanwhile, so its own file is put back first.
  let other: vscode.TextEditor | undefined;
  const listener = vscode.window.onDidChangeActiveTextEditor(editor => { if (editor && editor.document !== document) { other = editor; } });
  const elsewhere = vscode.window.activeTextEditor;
  if (elsewhere && elsewhere.document !== document) { other = elsewhere; }
  if (!await bringToFront(document)) { listener.dispose(); return undefined; }
  try { await vscode.commands.executeCommand(selection ? 'editor.action.formatSelection' : 'editor.action.formatDocument'); } catch { /* The message below covers it. */ }
  listener.dispose();
  if (other) { await vscode.window.showTextDocument(other.document, { viewColumn: other.viewColumn, preview: isPreview(other.document) }); }
  if (document.version !== before) { return FORMATTED; }
  return `The formatter changed nothing. It may have failed, or there isn't one for ${selection ? 'selected lines in ' : ''}${document.languageId}.`;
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

/** Only runs the formatter the user has for this language. `none` means VS Code has no formatter for it. */
export async function format(none: boolean): Promise<void> {
  const editor = await currentEditor();
  if (!editor) { return; }
  if (none) { void vscode.window.showInformationMessage(`Nothing was changed, because VS Code has no formatter for ${editor.document.languageId}.`); return; }
  const result = await runFormatter(editor.document);
  if (result === undefined) { void vscode.window.showInformationMessage(MOVED_ON); } else { showQuietly(result); }
}

export async function removeBlankLines(most: 'none' | 'setting', everywhere = false): Promise<void> {
  const editor = await currentEditor();
  if (!editor) { return; }
  const { maxBlankLines } = await settingsFor(editor.document);
  const inspected = inspectText(editor.document, everywhere);
  if (!inspected) { return; }
  const options = { trimTrailing: false, finalNewline: false, maxBlank: most === 'none' ? 0 : maxBlankLines };
  const result = tidyText(inspected, options, selectedLines(editor));
  await apply(editor, result, undefined, !everywhere && inspected.rules === 'end' ? `To do it anyway, use "${EVERYWHERE}".` : '');
}

export async function convertIndentation(to: 'tabs' | 'spaces'): Promise<void> {
  const editor = await currentEditor();
  if (!editor) { return; }
  const style = await styleFor(editor.document.uri), inspected = inspectText(editor.document);
  if (!inspected) { return; }
  const tabSize = style.tabSize ?? (Number(editor.options.tabSize) || 4);
  const { edits, kept, refused } = planIndent(inspected.lines, inspected.protection, inspected.rules, to, tabSize, selectedLines(editor));
  if (refused) { void vscode.window.showInformationMessage(`The indentation wasn't changed: ${refused}.`); return; }
  await apply(editor, { edits: edits.map(toTextEdit), changes: { indented: edits.length }, kept, notes: [] });
  editor.options = { insertSpaces: to === 'spaces', tabSize };
}

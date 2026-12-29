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
const MAX_HIGHLIGHTS = 10_000;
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

async function apply(editor: vscode.TextEditor, result: Tidied, formatter?: string, hint?: string): Promise<void> {
  if (await applyToEditor(editor, result)) { report(result, formatter, hint); } else { void vscode.window.showWarningMessage('Nothing was changed: the file is read-only, or it changed in the meantime.'); }
}

/** Inspects the editor's text. Call it just before the edit, so nothing can change in between. */
function inspectEditor(editor: vscode.TextEditor, everywhere = false, before = ''): Inspected | undefined {
  const inspected = inspect(editor.document, everywhere);
  if (typeof inspected !== 'string') { return inspected; }
  void vscode.window.showInformationMessage(`${before} Nothing was tidied, because ${inspected}.`.trim());
  return undefined;
}

/** Runs the formatter the user has for this language, then tidies. A file that can't be tidied isn't formatted either. */
export async function tidyCurrent(): Promise<void> {
  const editor = await currentEditor();
  if (!editor) { return; }
  const { document } = editor, settings = await settingsFor(document), mixed = await isMixedOnDisk(document);
  if (!inspectEditor(editor)) { return; }
  const chosen = selectedLines(editor), lineCount = document.lineCount;
  const formatter = await (chosen ? formatLines(editor, chosen) : runFormatter(document));
  if (vscode.window.activeTextEditor?.document !== document) { return; }
  const inspected = inspectEditor(editor, false, formatter);
  if (!inspected) { return; }
  const ranges = chosen && linesAfter(editor, chosen, document.lineCount - lineCount);
  await apply(editor, ranges ? tidyText(inspected, settings, ranges) : tidyFile(document, inspected, settings, mixed), formatter);
}

/** The chosen lines, after a formatter made the file longer or shorter inside them. */
function linesAfter(editor: vscode.TextEditor, chosen: LineRange[], added: number): LineRange[] {
  if (!added) { return chosen; }
  return chosen.length === 1 ? [{ first: chosen[0].first, last: chosen[0].last + added }] : selectedLines(editor) ?? [];
}

/** Selects whole lines first, because some formatters also change the line a selection only just touches. */
async function formatLines(editor: vscode.TextEditor, chosen: LineRange[]): Promise<string> {
  const before = editor.selections, { document } = editor, { version } = document;
  editor.selections = chosen.map(({ first, last }) => new vscode.Selection(first, 0, last, document.lineAt(last).text.length));
  const result = await runFormatter(document, true);
  if (document.version === version) { editor.selections = before; }
  return result;
}

/** Runs the formatter VS Code uses for this language, and says what came of it. VS Code doesn't tell an extension whether there is one, or that it failed. */
async function runFormatter(document: vscode.TextDocument, selection = false): Promise<string> {
  const before = document.version;
  try { await vscode.commands.executeCommand(selection ? 'editor.action.formatSelection' : 'editor.action.formatDocument'); } catch { /* The message below covers it. */ }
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
  showQuietly(await runFormatter(editor.document));
}

export async function removeBlankLines(most: 'none' | 'setting', everywhere = false): Promise<void> {
  const editor = await currentEditor();
  if (!editor) { return; }
  const { maxBlankLines } = await settingsFor(editor.document);
  const inspected = inspectEditor(editor, everywhere);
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
  const highlight = toggleHighlight(editor, on => {
    pick.title = `Found ${total}. Click the eye to ${on ? 'stop showing' : 'show'} them.`;
    pick.buttons = [{ iconPath: new vscode.ThemeIcon(on ? 'eye-closed' : 'eye'), tooltip: on ? 'Click to stop' : 'Click to show' }];
  });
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
    pick.onDidTriggerButton(highlight.toggle);
    pick.onDidHide(() => { resolve(undefined); highlight.dispose(); pick.dispose(); });
    pick.show();
  });
}

/** Marks every hidden character in the file, or stops. Some have no width, so each also gets a block in front of it. */
function toggleHighlight(editor: vscode.TextEditor, changed: (on: boolean) => void): { toggle: () => void; dispose: () => void } {
  const color = new vscode.ThemeColor('editorWarning.foreground');
  const style = vscode.window.createTextEditorDecorationType({
    backgroundColor: color, overviewRulerColor: color, overviewRulerLane: vscode.OverviewRulerLane.Full,
    before: { contentText: '\u00a0', backgroundColor: color, width: '1ch' },
  });
  let on = false;
  changed(on);
  return {
    toggle: () => {
      on = !on;
      const found = on ? findHidden(splitLines(editor.document.getText()), MAX_HIGHLIGHTS) : [];
      editor.setDecorations(style, found.map(({ line, char }) => new vscode.Range(line, char, line, char + 1)));
      changed(on);
    },
    dispose: () => style.dispose(),
  };
}

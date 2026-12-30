// Tidies a file without being asked: when it is saved, when the user goes to another file, and when they leave the window.
// It never runs a formatter, never saves, and shows no messages.

import * as vscode from 'vscode';
import { keepLines, moved } from './cursor';
import { isExcluded, Moment, settingsFor, tidiesOn } from './settings';
import { placeRefusal } from './target';
import { inspect, tidyFile } from './tidy';

/** The last editor of a file that isn't on screen any more. It still knows where the cursor was. */
const leftEditors = new WeakMap<vscode.TextDocument, vscode.TextEditor>();
/** VS Code puts the cursor back on the line number it had, so after lines were removed above it, it has to move. */
const newCursors = new WeakMap<vscode.TextDocument, { old: readonly vscode.Selection[]; now: vscode.Selection[] }>();

export function tidyAutomatically(): vscode.Disposable[] {
  let last = vscode.window.activeTextEditor;
  return [
    vscode.window.onDidChangeActiveTextEditor(editor => {
      const left = last;
      last = editor;
      if (!left || left.document === editor?.document) { return; }
      leftEditors.set(left.document, left);
      void tidyUnsaved(left.document, 'tidyOnClickOut', () => vscode.window.activeTextEditor?.document !== left.document);
    }),
    vscode.window.onDidChangeTextEditorSelection(({ textEditor, kind }) => {
      // When a file is shown again, VS Code restores its cursor. That is the only change without a kind.
      if (kind === undefined) { putCursorBack(textEditor); } else { newCursors.delete(textEditor.document); }
    }),
    vscode.window.onDidChangeWindowState(({ focused }) => {
      const document = vscode.window.activeTextEditor?.document;
      if (!focused && document) { void tidyUnsaved(document, 'tidyOnLeaveWindow', () => !vscode.window.state.focused); }
    }),
    vscode.workspace.onWillSaveTextDocument(event => {
      const { document, reason } = event;
      // Auto save after a delay happens while the user is typing, so it would remove the space they just typed.
      if (reason === vscode.TextDocumentSaveReason.AfterDelay) { return; }
      const onSave = tidiesOn(document, 'tidyOnSave');
      if (reason === vscode.TextDocumentSaveReason.Manual) {
        if (onSave) { event.waitUntil(editsFor(document, false, () => true)); }
      } else if (onSave || tidiesOn(document, 'tidyOnClickOut') || tidiesOn(document, 'tidyOnLeaveWindow')) {
        event.waitUntil(editsFor(document, true, () => onSave || tidiesOn(document, vscode.window.state.focused ? 'tidyOnClickOut' : 'tidyOnLeaveWindow')));
      }
    }),
  ];
}

/** Files without unsaved changes are left alone, so that looking at a file never changes it. */
async function tidyUnsaved(document: vscode.TextDocument, moment: Moment, stillAway: () => boolean): Promise<void> {
  if (!document.isDirty || !tidiesOn(document, moment) || savedByVSCode(document, moment)) { return; }
  const edits = await editsFor(document, true, () => document.isDirty && !document.isClosed && stillAway());
  if (!edits.length) { return; }
  const edit = new vscode.WorkspaceEdit();
  edit.set(document.uri, edits);
  await vscode.workspace.applyEdit(edit);
}

/** True if VS Code saves the file at this moment. Then it is tidied as part of that save, so it doesn't end up unsaved again. */
function savedByVSCode(document: vscode.TextDocument, moment: Moment): boolean {
  const autoSave = vscode.workspace.getConfiguration('files', document).get('autoSave');
  return document.uri.scheme !== 'untitled' && (autoSave === 'onFocusChange' || (moment === 'tidyOnLeaveWindow' && autoSave === 'onWindowChange'));
}

/** `wanted` is asked again after the settings were read, because the user may have moved on. */
async function editsFor(document: vscode.TextDocument, keepCursor: boolean, wanted: () => boolean): Promise<vscode.TextEdit[]> {
  if (placeRefusal(document.uri) || isExcluded(document.uri, document.languageId)) { return []; }
  const settings = await settingsFor(document), inspected = inspect(document);
  if (typeof inspected === 'string' || !wanted()) { return []; }
  const onScreen = vscode.window.visibleTextEditors.filter(e => e.document === document), left = leftEditors.get(document);
  const old = onScreen.length ? onScreen.flatMap(e => e.selections) : newCursors.get(document)?.now ?? left?.selections ?? [];
  if (keepCursor) { keepLines(inspected.lines, inspected.protection, old.flatMap(s => [s.anchor.line, s.active.line])); }
  const { edits, lineEnding } = tidyFile(document, inspected, settings);
  // Also for a file on screen, because VS Code may be closing it right now. If it isn't, VS Code moves the cursor itself.
  if (keepCursor && onScreen.length < 2 && old.length && edits.length) {
    const move = (at: vscode.Position): vscode.Position => { const { line, character } = moved(at, edits); return new vscode.Position(line, character); };
    newCursors.set(document, { old: onScreen[0]?.selections ?? left?.selections ?? old, now: old.map(s => new vscode.Selection(move(s.anchor), move(s.active))) });
  }
  return lineEnding === undefined ? edits : [...edits, vscode.TextEdit.setEndOfLine(lineEnding)];
}

function putCursorBack(editor: vscode.TextEditor): void {
  const { document, selections } = editor, cursors = newCursors.get(document);
  if (!cursors) { return; }
  if (cursors.now.length === selections.length && cursors.now.every((s, i) => s.isEqual(selections[i]))) { newCursors.delete(document); return; }
  // VS Code also cuts the old position to the length of the line that is there now.
  const isOld = ({ anchor, active }: vscode.Selection, i: number): boolean => anchor.isEqual(document.validatePosition(cursors.old[i].anchor)) && active.isEqual(document.validatePosition(cursors.old[i].active));
  if (cursors.old.length !== selections.length || !selections.every(isOld)) { return; }
  newCursors.delete(document);
  editor.selections = cursors.now;
  editor.revealRange(cursors.now[0]);
}

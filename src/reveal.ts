// Lights up hidden characters and keeps them lit: in one file until VS Code closes, or in every file.

import * as vscode from 'vscode';
import { afterClick, afterShow, DOUBLE_CLICK_MS, DoubleClick, findHidden, Hidden, labelledByVsCode, MAX_HIDDEN, Shown } from './hidden';
import { read } from './settings';
import { plainName, plural } from './summary';
import { MAX_BYTES, refusal, TOO_LARGE } from './target';
import { splitLines } from './text';
import { isBoolean } from './values';

const STATUS_MS = 6000;
const MAX_HIGHLIGHTS = 10_000;
const REDRAW_MS = 150;
const LIMITED = `Only the first ${MAX_HIGHLIGHTS.toLocaleString('en')} hidden characters are lit.`;
const EVERYWHERE = 'showHiddenCharactersEverywhere';
const BUTTON = 'showHiddenCharactersButton';

const settings = (): vscode.WorkspaceConfiguration => vscode.workspace.getConfiguration('simpleFileFormatter');

const enabled = (name: string): boolean => read(settings(), name, isBoolean, false);

/** The files lit on their own. Forgotten when VS Code closes, but kept when the window is reloaded. */
const files = new Set<string>();
const KEPT = 'hiddenCharacterFiles';
/** VS Code's main process keeps its number through Reload Window, and gets a new one when VS Code starts again. */
const running = (): string => process.env.VSCODE_PID ?? vscode.env.sessionId;
let keep: () => void = () => { /* Set when the extension starts. */ };
let always = false;
let saving: Thenable<unknown> = Promise.resolve();
let redraw: () => void = () => { /* Set when the extension starts. */ };

const shownFor = (uri: vscode.Uri): Shown => (always ? 'always' : files.has(uri.toString()) ? 'file' : 'off');

/** The file lit while its list is open. Nothing is kept, so closing the list leaves things as they were. */
let listed: { file: string } | undefined;
const lit = (uri: vscode.Uri): boolean => shownFor(uri) !== 'off' || listed?.file === uri.toString();

function show(uri: vscode.Uri | undefined, shown: Shown): void {
  if (shown === 'file' && uri) { files.add(uri.toString()); }
  if (shown === 'off' && uri) { files.delete(uri.toString()); }
  // Off from "every file" means off in every file.
  if (shown === 'always' || (shown === 'off' && always)) { files.clear(); }
  if (always !== (shown === 'always')) {
    always = shown === 'always';
    const value = always || undefined;
    saving = saving.then(() => settings().update(EVERYWHERE, value, vscode.ConfigurationTarget.Global)).then(undefined, (error: Error) => {
      void vscode.window.showWarningMessage(`That choice couldn't be saved in your settings: ${plainName(error.message)}`);
    });
  }
  keep();
  redraw();
}

/** The commands, the highlights and the status bar button. */
export function hiddenCharacters(memory: vscode.Memento): vscode.Disposable[] {
  const before = memory.get<{ running: string; files: string[] }>(KEPT);
  if (before?.running === running()) { before.files.forEach(file => files.add(file)); }
  keep = () => { void memory.update(KEPT, { running: running(), files: [...files] }); };
  // Characters with no width also get a block in front of them, or there would be nothing to see.
  const color = new vscode.ThemeColor('editorWarning.foreground');
  const base = {
    backgroundColor: color, overviewRulerColor: color, overviewRulerLane: vscode.OverviewRulerLane.Full,
    rangeBehavior: vscode.DecorationRangeBehavior.ClosedClosed,
  };
  const wide = vscode.window.createTextEditorDecorationType(base);
  const thin = vscode.window.createTextEditorDecorationType({ ...base, before: { contentText: '\u00a0', backgroundColor: color, width: '1ch' } });

  const button = vscode.window.createStatusBarItem('simpleFileFormatter.hidden', vscode.StatusBarAlignment.Right, 89);
  button.name = 'Simple File Formatter: Hidden Characters';
  button.command = 'simpleFileFormatter.clickHiddenCharacters';
  const clicks = new DoubleClick();

  /** Files whose highlights stopped at the limit, and whether the user was told. */
  const stopped = new WeakSet<vscode.TextDocument>();

  const draw = (editor: vscode.TextEditor): void => {
    const { document } = editor;
    const text = !lit(document.uri) || document.uri.scheme === 'output' ? '' : document.getText();
    const all = text && text.length <= MAX_BYTES ? findHidden(splitLines(text), MAX_HIGHLIGHTS) : [];
    const found = all.slice(0, MAX_HIGHLIGHTS);
    if (all.length > MAX_HIGHLIGHTS) {
      if (!stopped.has(document)) { vscode.window.setStatusBarMessage(`$(warning) ${LIMITED}`, STATUS_MS); }
      stopped.add(document);
    } else {
      stopped.delete(document);
    }
    const labels = vscode.workspace.getConfiguration('editor', document).get('renderControlCharacters', true);
    // A block in front of a space or of VS Code's own label would mark the same character twice.
    // VS Code draws the last three as a \ufffd of their own, so they have width too.
    const hasWidth = (h: Hidden): boolean => h.replacement === ' ' || (labels && labelledByVsCode(h)) || ['U+FEFF', 'U+2028', 'U+2029'].includes(h.code);
    const ranges = (width: boolean): vscode.Range[] => found.filter(h => hasWidth(h) === width)
      .map(({ line, char }) => new vscode.Range(line, char, line, char + 1));
    editor.setDecorations(wide, ranges(true));
    editor.setDecorations(thin, ranges(false));
  };

  const updateButton = (): void => {
    const editor = vscode.window.activeTextEditor;
    if (!editor || !enabled(BUTTON)) { button.hide(); return; }
    const { document } = editor, shown = shownFor(document.uri);
    const big = shown !== 'off' && document.getText().length > MAX_BYTES;
    button.text = big ? '$(warning) Hidden: Too Big' : { off: '$(eye-closed) Hidden: Off', file: '$(eye) Hidden: This File', always: '$(eye) Hidden: All Files' }[shown];
    const state = {
      off: 'Show hidden characters. One click: this file. Two quick clicks: all files.',
      file: 'Hidden characters are shown in this file. One click: off. Two quick clicks: all files.',
      always: 'Hidden characters are shown in all files. One click: off for every file. Two quick clicks: stay on for all files.',
    }[shown];
    const why = big ? `Hidden characters aren't shown in this file, because ${TOO_LARGE}. ` : stopped.has(document) ? `${LIMITED} ` : '';
    button.tooltip = `${why}${state}`;
    button.show();
  };

  redraw = () => { vscode.window.visibleTextEditors.forEach(draw); updateButton(); };
  always = enabled(EVERYWHERE);

  // Waits a moment while the user types, without putting the redraw off again at every key.
  let waiting: NodeJS.Timeout | undefined;
  const changed = new Set<vscode.TextDocument>();
  const onType = ({ document }: vscode.TextDocumentChangeEvent): void => {
    if (!lit(document.uri)) { return; }
    changed.add(document);
    waiting ??= setTimeout(() => {
      waiting = undefined;
      vscode.window.visibleTextEditors.filter(e => changed.has(e.document)).forEach(draw);
      changed.clear();
      updateButton();
    }, REDRAW_MS);
  };

  const command = (id: string, run: () => unknown): vscode.Disposable => vscode.commands.registerCommand(`simpleFileFormatter.${id}`, run);
  redraw();

  return [
    wide, thin, button,
    command('showHiddenCharacters', showHidden),
    command('showHiddenCharactersSettings', listHidden),
    command('hideHiddenCharacters', () => show(vscode.window.activeTextEditor?.document.uri, 'off')),
    command('clickHiddenCharacters', () => {
      const uri = vscode.window.activeTextEditor?.document.uri;
      if (uri) { show(uri, afterClick(shownFor(uri), clicks.isSecond())); }
    }),
    vscode.window.onDidChangeVisibleTextEditors(redraw),
    vscode.window.onDidChangeActiveTextEditor(updateButton),
    vscode.workspace.onDidChangeTextDocument(onType),
    vscode.workspace.onDidChangeConfiguration(e => {
      if (e.affectsConfiguration(`simpleFileFormatter.${EVERYWHERE}`)) {
        always = enabled(EVERYWHERE);
        if (always) { files.clear(); keep(); }
        redraw();
      } else if (e.affectsConfiguration(`simpleFileFormatter.${BUTTON}`)) { updateButton(); }
      if (e.affectsConfiguration('editor.renderControlCharacters')) { redraw(); }
    }),
    new vscode.Disposable(() => clearTimeout(waiting)),
  ];
}

/** Lights up the hidden characters in the file in front, and leaves them lit. */
function showHidden(): void {
  const document = vscode.window.activeTextEditor?.document;
  if (!document) { void vscode.window.showInformationMessage('Open a text file first.'); return; }
  const text = document.getText();
  if (text.length > MAX_BYTES) { vscode.window.setStatusBarMessage(`$(warning) Hidden characters aren't shown, because ${TOO_LARGE}.`, STATUS_MS); return; }
  show(document.uri, afterShow(shownFor(document.uri)));
  if (!findHidden(splitLines(text), 0).length) { vscode.window.setStatusBarMessage('$(info) No hidden characters in this file.', STATUS_MS); }
}

/** Lists the hidden characters so the user can remove the ones they tick. They are lit while the list is open. */
async function listHidden(): Promise<void> {
  const editor = vscode.window.activeTextEditor;
  if (!editor) { void vscode.window.showInformationMessage('Open a text file first.'); return; }
  const { document } = editor, version = document.version, text = document.getText();
  if (text.length > MAX_BYTES) { void vscode.window.showInformationMessage(`Hidden characters aren't shown, because ${TOO_LARGE}.`); return; }
  const chosen = await pickHidden(editor, findHidden(splitLines(text)));
  if (!chosen?.length) { return; }
  const refused = await refusal(document.uri);
  if (refused) { void vscode.window.showInformationMessage(`Nothing was removed, because ${refused}.`); return; }
  if (document.version !== version) { void vscode.window.showWarningMessage('Nothing was removed: the file changed in the meantime.'); return; }
  const done = await editor.edit(builder => {
    for (const { line, char, replacement } of chosen) { builder.replace(new vscode.Range(line, char, line, char + 1), replacement); }
  });
  if (done) { vscode.window.setStatusBarMessage(`$(check) Removed ${plural(chosen.length, 'hidden character')}.`, STATUS_MS); } else { void vscode.window.showWarningMessage('Nothing was removed: the file is read-only.'); }
}

/** The list. Its eye closes it: one click keeps this file lit, two light every file. Closing it any other way changes nothing. */
function pickHidden(editor: vscode.TextEditor, found: Hidden[]): Promise<Hidden[] | undefined> {
  const pick = vscode.window.createQuickPick<vscode.QuickPickItem & { hidden: Hidden }>();
  const total = !found.length ? 'No hidden characters' : found.length > MAX_HIDDEN ? `First ${plural(MAX_HIDDEN, 'hidden character')}` : plural(found.length, 'hidden character');
  // The list stops sooner than the highlights do, so the file is counted again.
  const tooMany = findHidden(splitLines(editor.document.getText()), MAX_HIGHLIGHTS).length > MAX_HIGHLIGHTS ? `. ${LIMITED}` : '';
  pick.title = always ? `${total}. Shown in all files. Eye: 1 click this file only${tooMany}` : `${total}. Eye: 1 click this file, 2 clicks all files${tooMany}`;
  pick.buttons = [{
    iconPath: new vscode.ThemeIcon('eye'),
    tooltip: always ? 'On for all files now. One click: keep this file only, and turn it off for every other file. Two quick clicks: stay on for all files. Either one closes this list.'
      : 'Keep showing them and close this list. One click: this file. Two quick clicks: all files.',
  }];
  pick.placeholder = found.length ? 'Tick, then OK, to remove' : 'Nothing to remove';
  pick.canSelectMany = true;
  pick.items = found.slice(0, MAX_HIDDEN).map(hidden => ({
    hidden, label: `Line ${hidden.line + 1}, column ${hidden.char + 1}`, description: `${hidden.name} (${hidden.code})${hidden.replacement ? ', becomes a space' : ''}`,
  }));
  const before = editor.selections, clicks = new DoubleClick();
  let moved: vscode.Selection | undefined, single: NodeJS.Timeout | undefined;
  const mine = { file: editor.document.uri.toString() };
  return new Promise(resolve => {
    pick.onDidChangeActive(([item]) => {
      if (!item) { return; }
      const { line, char } = item.hidden, range = new vscode.Range(line, char, line, char + 1);
      moved = editor.selection = new vscode.Selection(range.start, range.end);
      editor.revealRange(range, vscode.TextEditorRevealType.InCenterIfOutsideViewport);
    });
    pick.onDidAccept(() => { resolve(pick.selectedItems.map(item => item.hidden)); pick.hide(); });
    // The list stays for a moment after one click, so that a second one can still reach the eye.
    pick.onDidTriggerButton(() => {
      const second = clicks.isSecond();
      clearTimeout(single);
      const done = (): void => { show(editor.document.uri, second ? 'always' : 'file'); pick.hide(); };
      if (second) { done(); } else { single = setTimeout(done, DOUBLE_CLICK_MS); }
    });
    pick.onDidHide(() => {
      // Put the cursor back, unless the user has moved it: a selection left behind would limit Tidy to that line.
      if (moved && editor.selection.isEqual(moved)) { editor.selections = before; }
      // A newer list may have taken over, and it keeps its own file lit.
      if (listed === mine) { listed = undefined; redraw(); }
      resolve(undefined);
      pick.dispose();
    });
    listed = mine;
    redraw();
    pick.show();
  });
}

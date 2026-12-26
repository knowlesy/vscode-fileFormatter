import * as vscode from 'vscode';
import { convertIndentation, findHiddenCharacters, format, removeBlankLines, tidyCurrent } from './commands';
import { tidyChanged, tidyChosen } from './folder';
import { isExcluded, settingsFor, tidiesOnSave } from './settings';
import { placeRefusal } from './target';
import { inspect, tidyFile } from './tidy';

const MENU: [label: string, command: string][] = [
  ['$(wand) Tidy File', 'tidy'], ['$(symbol-structure) Format Code', 'format'], ['$(fold) Squeeze Blank Lines', 'squeezeBlankLines'],
  ['$(trash) Remove All Blank Lines', 'removeBlankLines'], ['$(whitespace) Convert Tabs to Spaces', 'tabsToSpaces'], ['$(whitespace) Convert Spaces to Tabs', 'spacesToTabs'],
  ['$(eye) Find Hidden Characters', 'findHiddenCharacters'], ['$(source-control) Tidy Files Changed in Git...', 'tidyChangedFiles'], ['$(folder) Tidy Folder...', 'tidyFolder'],
];

export function activate(context: vscode.ExtensionContext): void {
  const command = (id: string, run: (...args: any[]) => unknown): vscode.Disposable => vscode.commands.registerCommand(`simpleFileFormatter.${id}`, run);
  const status = vscode.window.createStatusBarItem('simpleFileFormatter.status', vscode.StatusBarAlignment.Right, 90);
  status.name = 'Simple File Formatter';
  status.text = '$(wand) Tidy';
  status.tooltip = 'Tidy, format and remove blank lines';
  status.command = 'simpleFileFormatter.showMenu';

  const updateStatus = (): void => {
    const uri = vscode.window.activeTextEditor?.document.uri;
    const on = vscode.workspace.getConfiguration('simpleFileFormatter').get('showStatusBarItem', true);
    if (on && uri && !placeRefusal(uri)) { status.show(); } else { status.hide(); }
  };

  context.subscriptions.push(
    status,
    command('tidy', () => tidyCurrent()),
    command('format', () => format(false)),
    command('formatWithoutFormatter', () => format(true)),
    command('removeBlankLines', () => removeBlankLines('none')),
    command('removeBlankLinesEverywhere', () => removeBlankLines('none', true)),
    command('squeezeBlankLines', () => removeBlankLines('setting')),
    command('tabsToSpaces', () => convertIndentation('spaces')),
    command('spacesToTabs', () => convertIndentation('tabs')),
    command('findHiddenCharacters', findHiddenCharacters),
    command('tidyFolder', (uri?: vscode.Uri, selected?: vscode.Uri[]) => tidyChosen(selected?.length ? selected : uri ? [uri] : [])),
    command('tidyChangedFiles', tidyChanged),
    command('showMenu', showMenu),
    vscode.window.onDidChangeActiveTextEditor(updateStatus),
    vscode.workspace.onDidChangeConfiguration(e => { if (e.affectsConfiguration('simpleFileFormatter.showStatusBarItem')) { updateStatus(); } }),
    vscode.workspace.onWillSaveTextDocument(event => {
      // Auto save after a delay happens while the user is typing, so it would remove the space they just typed.
      if (event.reason !== vscode.TextDocumentSaveReason.AfterDelay && tidiesOnSave(event.document)) { event.waitUntil(editsForSave(event.document)); }
    }),
  );
  updateStatus();
}

async function showMenu(): Promise<void> {
  const items = MENU.map(([label, command]) => ({ label, command }));
  const chosen = await vscode.window.showQuickPick(items, { title: 'Simple File Formatter', placeHolder: 'What would you like to do?' });
  if (chosen) { await vscode.commands.executeCommand(`simpleFileFormatter.${chosen.command}`); }
}

async function editsForSave(document: vscode.TextDocument): Promise<vscode.TextEdit[]> {
  if (placeRefusal(document.uri) || isExcluded(document.uri, document.languageId)) { return []; }
  const settings = await settingsFor(document), inspected = inspect(document);
  if (typeof inspected === 'string') { return []; }
  const { edits, lineEnding } = tidyFile(document, inspected, settings);
  return lineEnding === undefined ? edits : [...edits, vscode.TextEdit.setEndOfLine(lineEnding)];
}

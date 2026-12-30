import * as vscode from 'vscode';
import { tidyAutomatically } from './automatic';
import { convertIndentation, format, removeBlankLines, tidyCurrent } from './commands';
import { tidyChosen, tidyUncommitted } from './folder';
import { hiddenCharacters } from './reveal';
import { read } from './settings';
import { placeRefusal } from './target';
import { isBoolean, isOneOf } from './values';

const MENU: [label: string, command: string][] = [
  ['$(wand) Tidy File', 'tidy'], ['$(symbol-structure) Format Code', 'format'],
  ['$(trash) Remove All Blank Lines', 'removeBlankLines'], ['$(whitespace) Convert Tabs to Spaces', 'tabsToSpaces'], ['$(whitespace) Convert Spaces to Tabs', 'spacesToTabs'],
  ['$(eye) Show Hidden Characters', 'showHiddenCharacters'], ['$(settings-gear) Show Hidden Characters Settings', 'showHiddenCharactersSettings'], ['$(source-control) Tidy Uncommitted Files...', 'tidyUncommittedFiles'], ['$(folder) Tidy Folder...', 'tidyFolder'],
];

export function activate(context: vscode.ExtensionContext): void {
  const command = (id: string, run: (...args: any[]) => unknown): vscode.Disposable => vscode.commands.registerCommand(`simpleFileFormatter.${id}`, run);
  const status = vscode.window.createStatusBarItem('simpleFileFormatter.status', vscode.StatusBarAlignment.Right, 90);
  status.name = 'Simple File Formatter';
  status.text = '$(wand) Tidy';
  // With one click taken by tidying, the menu is a link in the tooltip.
  const tidyTooltip = new vscode.MarkdownString('Tidy this file\n\n[More actions...](command:simpleFileFormatter.showMenu)');
  tidyTooltip.isTrusted = { enabledCommands: ['simpleFileFormatter.showMenu'] };

  const updateStatus = (): void => {
    const uri = vscode.window.activeTextEditor?.document.uri;
    const settings = vscode.workspace.getConfiguration('simpleFileFormatter'), straightAway = read(settings, 'statusBarClick', isOneOf('tidy', 'menu'), 'tidy') === 'tidy';
    status.tooltip = straightAway ? tidyTooltip : 'Tidy, format and remove blank lines';
    status.command = straightAway ? 'simpleFileFormatter.tidy' : 'simpleFileFormatter.showMenu';
    if (read(settings, 'showStatusBarItem', isBoolean, true) && uri && !placeRefusal(uri)) { status.show(); } else { status.hide(); }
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
    command('tidyFolder', (uri?: vscode.Uri, selected?: vscode.Uri[]) => tidyChosen(selected?.length ? selected : uri ? [uri] : [])),
    command('tidyUncommittedFiles', tidyUncommitted),
    command('showMenu', showMenu),
    vscode.window.onDidChangeActiveTextEditor(updateStatus),
    vscode.workspace.onDidChangeConfiguration(e => { if (e.affectsConfiguration('simpleFileFormatter')) { updateStatus(); } }),
    ...tidyAutomatically(),
    ...hiddenCharacters(context.workspaceState),
  );
  updateStatus();
}

async function showMenu(): Promise<void> {
  const items = MENU.map(([label, command]) => ({ label, command }));
  const chosen = await vscode.window.showQuickPick(items, { title: 'Simple File Formatter', placeHolder: 'What would you like to do?' });
  if (chosen) { await vscode.commands.executeCommand(`simpleFileFormatter.${chosen.command}`); }
}

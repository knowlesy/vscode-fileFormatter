// Tidies many files at once. Nothing changes until the user has seen the count and chosen to go on.

import * as vscode from 'vscode';
import { changedFiles } from './git';
import { plan } from './plan';
import { ConfigCache, coversPath, isExcluded, Settings, settingsFor } from './settings';
import { hasMixedEndings } from './lineendings';
import { plainName, plural } from './summary';
import { MAX_BYTES, placeRefusal, refusal } from './target';
import { splitLines } from './text';
import { rewrite } from './rewrite';
import { inspect, Tidied, tidyFile } from './tidy';
import { Disk, Entry, Walk, walk } from './walk';

const MAX_FILES = 1000;
const MAX_ENTRIES = 50_000;

/** Files that would change, and why others were left out. */
interface Found { changes: vscode.Uri[]; checked: number; skipped: Map<string, number>; kept: number; stoppedEarly: boolean }

type Progress = vscode.Progress<{ message: string }>;

export async function tidyUncommitted(): Promise<void> {
  const files = await changedFiles();
  if (!files) { void vscode.window.showInformationMessage("Uncommitted files can't be listed: Git support is off in VS Code."); return; }
  const inside = files.filter(uri => vscode.workspace.getWorkspaceFolder(uri) && !isHidden(uri));
  if (!inside.length) { void vscode.window.showInformationMessage('Git lists no uncommitted files in this window.'); return; }
  await tidyMany('uncommitted files', async () => ({ files: inside.slice(0, MAX_FILES), stoppedEarly: inside.length > MAX_FILES }));
}

/** Tidies the folders and files the user chose, or a workspace folder. */
export async function tidyChosen(chosen: vscode.Uri[]): Promise<void> {
  const targets = chosen.length ? chosen : await pickFolder();
  if (!targets) { return; }
  const name = targets.length === 1 ? targets[0].path.split('/').pop()! : plural(targets.length, 'selected item');
  await tidyMany(name, async token => {
    const files = new Map<string, vscode.Uri>();
    let stoppedEarly = false;
    for (const uri of targets) {
      const found = await listFiles(uri, token);
      found.files.forEach(file => files.set(file.toString(), file));
      stoppedEarly ||= found.stoppedEarly;
    }
    return { files: [...files.values()].slice(0, MAX_FILES), stoppedEarly: stoppedEarly || files.size > MAX_FILES };
  });
}

async function pickFolder(): Promise<vscode.Uri[] | undefined> {
  const folders = vscode.workspace.workspaceFolders ?? [];
  if (!folders.length) { void vscode.window.showInformationMessage('Open a folder first.'); return undefined; }
  const folder = folders.length === 1 ? folders[0] : await vscode.window.showWorkspaceFolderPick({ placeHolder: 'Folder to tidy' });
  return folder && [folder.uri];
}

async function tidyMany(name: string, list: (token: vscode.CancellationToken) => Promise<{ files: vscode.Uri[]; stoppedEarly: boolean }>): Promise<void> {
  const configs: ConfigCache = new Map();
  const found = await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: `Checking ${plainName(name)}`, cancellable: true }, async (progress, token) => {
    const { files, stoppedEarly } = await list(token);
    const result = await check(files, configs, progress, token);
    return token.isCancellationRequested ? undefined : { ...result, stoppedEarly };
  });
  if (!found) { void vscode.window.showInformationMessage('Cancelled. Nothing was changed.'); return; }
  const count = `${found.changes.length.toLocaleString('en')} of ${plural(found.checked, 'file')}`, detail = describeFound(found);
  if (!found.changes.length) { void vscode.window.showInformationMessage(`Nothing to tidy in ${plural(found.checked, 'file')}. ${detail}`.trim()); return; }
  const choice = await vscode.window.showInformationMessage(`Tidy ${count}?`, { modal: true, detail: `${detail}\n\nPreview lists every change and lets you leave some out.`.trim() }, 'Preview', 'Tidy Now');
  if (choice) { await change(found.changes, configs, choice === 'Preview'); }
}

function describeFound({ checked, skipped, kept, stoppedEarly }: Found): string {
  const lines = [...skipped].map(([reason, count]) => `${plural(count, 'file')} skipped: ${reason.replace(/^it is /, '')}.`);
  if (kept) { lines.push(`${plural(kept, 'line')} left alone, such as multi-line strings and code blocks.`); }
  if (stoppedEarly) { lines.unshift(`There are too many files, so only the first ${checked.toLocaleString('en')} were checked.`); }
  return lines.join('\n');
}

async function check(files: vscode.Uri[], configs: ConfigCache, progress: Progress, token: vscode.CancellationToken): Promise<Omit<Found, 'stoppedEarly'>> {
  const found = { changes: [] as vscode.Uri[], checked: files.length, skipped: new Map<string, number>(), kept: 0 };
  for (const [i, uri] of files.entries()) {
    if (token.isCancellationRequested) { break; }
    progress.report({ message: `${i + 1} of ${files.length}` });
    const result = await checkFile(uri, configs);
    if (typeof result === 'string') { found.skipped.set(result, (found.skipped.get(result) ?? 0) + 1); continue; }
    if (!result) { continue; }
    found.kept += result.kept.length;
    if (result.edits.length || result.lineEnding !== undefined) { found.changes.push(uri); }
  }
  return found;
}

/** The result for one file, undefined if there is nothing to do, or why it was skipped. */
async function checkFile(uri: vscode.Uri, configs: ConfigCache): Promise<Tidied | string | undefined> {
  const refused = await refusal(uri);
  if (refused) { return refused; }
  const text = await readText(uri);
  if (typeof text !== 'string') { return text.skipped; }
  const mixed = hasMixedEndings(text);
  // Opening a document is slow, so first see if anything at all could change without any protection.
  const settings = await settingsFor({ uri, languageId: '' }, configs), unsaved = vscode.workspace.textDocuments.some(d => d.isDirty && d.uri.toString() === uri.toString());
  if (!unsaved && !mixed && !mayChange(uri, text, settings)) { return undefined; }
  let document: vscode.TextDocument;
  try { document = await vscode.workspace.openTextDocument(uri); } catch { return "VS Code can't open the text"; }
  if (isExcluded(uri, document.languageId)) { return undefined; }
  const exact = await settingsFor(document, configs), inspected = inspect(document);
  if (typeof inspected === 'string') { return inspected.replace(/ \(line \d+\)$/, ''); }
  const result = tidyFile(document, inspected, exact, mixed);
  // Saving would make mixed line endings match, even inside a string.
  return mixed && !result.changes.mixedEndings && !result.lineEnding && exact.lineEndings !== 'keep' ? 'mixed line endings around a multi-line string' : result;
}

async function readText(uri: vscode.Uri): Promise<string | { skipped: string | undefined }> {
  try {
    const { type, size } = await vscode.workspace.fs.stat(uri);
    if (type !== vscode.FileType.File) { return { skipped: undefined }; }
    if (size > MAX_BYTES) { return { skipped: `larger than ${MAX_BYTES / 1_000_000} MB` }; }
    const bytes = await vscode.workspace.fs.readFile(uri);
    if (bytes.includes(0)) { return { skipped: undefined }; }
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch (error) {
    return { skipped: error instanceof TypeError ? 'not UTF-8 text' : "couldn't be read" };
  }
}

/** Settings can differ by language, which isn't known yet, so this uses the strictest. */
function mayChange(uri: vscode.Uri, text: string, { lineEndings: wanted }: Settings): boolean {
  if (vscode.workspace.getConfiguration('simpleFileFormatter', uri).inspect('lineEndings')?.languageIds?.length) { return true; }
  if (wanted === '\n' ? text.includes('\r') : wanted === '\r\n' && /[^\r]\n/.test(text)) { return true; }
  return plan(splitLines(text), undefined, { trimTrailing: true, maxBlank: 0, finalNewline: true }).edits.length > 0;
}

interface Planned { document: vscode.TextDocument; version: number; edits: vscode.TextEdit[]; lineEnding?: vscode.EndOfLine }

/** Works out the edits again, in case a file changed while the user was deciding, and applies them. */
async function change(files: vscode.Uri[], configs: ConfigCache, preview: boolean): Promise<void> {
  const planned: Planned[] = [];
  for (const uri of files) {
    const result = await checkFile(uri, configs);
    if (!result || typeof result === 'string') { continue; }
    const document = await vscode.workspace.openTextDocument(uri);
    if (result.edits.length || result.lineEnding !== undefined) { planned.push({ document, version: document.version, edits: result.edits, lineEnding: result.lineEnding }); }
  }
  let changed = 0, failed = 0;
  const front = vscode.window.activeTextEditor;
  // Undo takes back everything that was applied together, so each file goes on its own. The preview can only show one lot.
  for (const batch of preview ? [planned] : planned.map(file => [file])) {
    const edit = new vscode.WorkspaceEdit(), unsaved = new Set<string>();
    for (const file of batch) {
      const { document, version, edits, lineEnding } = file;
      // Skips a file that was edited since the edits were worked out.
      if (document.version !== version) { continue; }
      // A file with nothing unsaved is written straight to disk, so that no save step can rewrite it.
      if (!preview && !document.isDirty) {
        if (await writeToDisk(file)) { changed++; } else { failed++; }
        continue;
      }
      const all = lineEnding === undefined ? edits : [...edits, vscode.TextEdit.setEndOfLine(lineEnding)];
      edit.set(document.uri, all.map((e): [vscode.TextEdit, vscode.WorkspaceEditEntryMetadata] => [e, { needsConfirmation: false, label: 'Tidy' }]));
      if (document.isDirty) { unsaved.add(document.uri.toString()); }
    }
    if (!edit.size) { continue; }
    if (preview) { askFirst(edit, files[0]); }
    for (const uri of await applyAndWatch(edit)) {
      changed++;
      // Files with unsaved edits stay unsaved, so the user's own changes aren't saved for them.
      if (unsaved.has(uri.toString())) { continue; }
      const document = await vscode.workspace.openTextDocument(uri);
      if (document.isDirty && !await saveAsItIs(document)) { failed++; }
    }
  }
  if (preview && front) { await vscode.window.showTextDocument(front.document, front.viewColumn); }
  const unsavedNote = failed ? ` ${plural(failed, 'file')} couldn't be saved, or changed in the meantime.` : '';
  void vscode.window.showInformationMessage(changed || failed ? `Tidied ${plural(changed, 'file')}.${unsavedNote}` : 'Nothing was changed.');
}

/** Writes the tidied text of a file that has nothing unsaved. VS Code then reads it again. */
async function writeToDisk({ document, version, edits, lineEnding }: Planned): Promise<boolean> {
  try {
    const disk = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(await vscode.workspace.fs.readFile(document.uri));
    const eol = (lineEnding ?? document.eol) === vscode.EndOfLine.CRLF ? '\r\n' : '\n';
    const splices = edits.map(({ range, newText }) => ({ start: document.offsetAt(range.start), end: document.offsetAt(range.end), text: newText }));
    const text = rewrite(disk, document.getText(), splices, eol);
    if (text === undefined || document.isDirty || document.version !== version) { return false; }
    await vscode.workspace.fs.writeFile(document.uri, new TextEncoder().encode(text));
    return true;
  } catch {
    return false;
  }
}

/**
 * Saves a file from the preview without format on save or any other save step. VS Code only offers that for the file in
 * front, so the file is shown for a moment, and closed again if it wasn't open.
 */
async function saveAsItIs(document: vscode.TextDocument): Promise<boolean> {
  const tabs = (): vscode.Tab[] => vscode.window.tabGroups.all.flatMap(group => group.tabs)
    .filter(tab => tab.input instanceof vscode.TabInputText && tab.input.uri.toString() === document.uri.toString());
  const open = tabs()[0];
  await vscode.window.showTextDocument(document, { preview: false, viewColumn: open?.group.viewColumn });
  if (vscode.window.activeTextEditor?.document !== document) { return false; }
  await vscode.commands.executeCommand('workbench.action.files.saveWithoutFormatting');
  if (!open && !document.isDirty) { await vscode.window.tabGroups.close(tabs()); }
  return !document.isDirty;
}

/**
 * Makes VS Code show its preview with every change ticked. It only shows a preview if some edit needs confirming, and it leaves
 * that one unticked. So this adds an edit that does nothing and isn't listed: creating a folder that exists, unless it exists.
 */
function askFirst(edit: vscode.WorkspaceEdit, file: vscode.Uri): void {
  edit.createFile(vscode.Uri.joinPath(file, '..'), { ignoreIfExists: true }, { needsConfirmation: true, label: 'Tidy' });
}

/** Applies an edit, and gives the files that really changed. The user can leave some out in the preview. */
async function applyAndWatch(edit: vscode.WorkspaceEdit): Promise<vscode.Uri[]> {
  const changed = new Map<string, vscode.Uri>();
  const listener = vscode.workspace.onDidChangeTextDocument(({ document: { uri }, contentChanges }) => {
    if (contentChanges.length && edit.has(uri)) { changed.set(uri.toString(), uri); }
  });
  try {
    return await vscode.workspace.applyEdit(edit) ? [...changed.values()] : [];
  } finally {
    listener.dispose();
  }
}

function isHidden(uri: vscode.Uri): boolean {
  const exclude = vscode.workspace.getConfiguration('files', uri).get<Record<string, unknown>>('exclude', {}), path = vscode.workspace.asRelativePath(uri, false);
  return placeRefusal(uri) !== undefined || isExcluded(uri) || Object.entries(exclude).some(([pattern, on]) => on === true && coversPath(pattern, path));
}

async function listFiles(start: vscode.Uri, token: vscode.CancellationToken): Promise<{ files: vscode.Uri[]; stoppedEarly: boolean }> {
  const type = await vscode.workspace.fs.stat(start).then(s => s.type, () => vscode.FileType.Unknown);
  if (type !== vscode.FileType.Directory) { return { files: type === vscode.FileType.File ? [start] : [], stoppedEarly: false }; }
  const root = vscode.workspace.getWorkspaceFolder(start)?.uri ?? start;
  const inside = start.path === root.path ? '' : `${start.path.slice(root.path.length).replace(/^\/|\/$/g, '')}/`;
  const found: Walk = await walk(diskAt(root), inside, {
    hidden: (path, siblings) => isHiddenIn(root, path, siblings), cancelled: () => token.isCancellationRequested, maxFiles: MAX_FILES, maxEntries: MAX_ENTRIES,
  });
  return { files: found.files.map(path => vscode.Uri.joinPath(root, path)), stoppedEarly: found.stoppedEarly };
}

/** Like files.exclude in the Explorer, including conditions such as {"when": "$(basename).ts"}. */
function isHiddenIn(root: vscode.Uri, path: string, siblings: Set<string>): boolean {
  const uri = vscode.Uri.joinPath(root, path), name = path.slice(path.lastIndexOf('/') + 1), base = name.replace(/\.[^.]*$/, '');
  if (isHidden(uri)) { return true; }
  const exclude = vscode.workspace.getConfiguration('files', root).get<Record<string, unknown>>('exclude', {});
  return Object.entries(exclude).some(([pattern, rule]) => {
    const when = (rule as { when?: unknown } | null)?.when;
    return typeof when === 'string' && siblings.has(when.replace('$(basename)', base)) && coversPath(pattern, path);
  });
}

function diskAt(root: vscode.Uri): Disk {
  const kind = (type: vscode.FileType): Entry['kind'] => (type === vscode.FileType.File ? 'file' : type === vscode.FileType.Directory ? 'folder' : 'other');
  return {
    list: async folder => (await vscode.workspace.fs.readDirectory(vscode.Uri.joinPath(root, folder)).then(e => e, () => [])).map(([name, type]) => ({ name, kind: kind(type) })),
    read: async path => vscode.workspace.fs.readFile(vscode.Uri.joinPath(root, path)).then(bytes => new TextDecoder().decode(bytes), () => undefined),
  };
}

// Which files may be changed at all.

import { constants } from 'node:fs';
import { access } from 'node:fs/promises';
import * as vscode from 'vscode';
import { SKIPPED_FOLDERS } from './walk';

export const MAX_BYTES = 5_000_000;
export const TOO_LARGE = `it is larger than ${MAX_BYTES / 1_000_000} MB`;

/** Why a file's place rules it out, or undefined if it doesn't. */
export function placeRefusal(uri: vscode.Uri): string | undefined {
  if (uri.scheme === 'untitled') { return undefined; }
  if (uri.scheme !== 'file' && vscode.workspace.fs.isWritableFileSystem(uri.scheme) !== true) { return "it isn't a file that can be saved"; }
  const folder = uri.path.split('/').find(part => SKIPPED_FOLDERS.has(part));
  return folder && `it is in ${folder}`;
}

/** Why this file must not be changed, worded to follow "because". */
export async function refusal(uri: vscode.Uri): Promise<string | undefined> {
  const place = placeRefusal(uri);
  if (place || uri.scheme === 'untitled') { return place; }
  try {
    if (((await vscode.workspace.fs.stat(uri)).permissions ?? 0) & vscode.FilePermission.Readonly) { return 'it is read-only'; }
  } catch {
    return undefined; // Not saved yet, or deleted: the text in the editor is all there is.
  }
  return uri.scheme === 'file' ? access(uri.fsPath, constants.W_OK).then(() => undefined, () => 'it is read-only') : undefined;
}

export function textRefusal(text: string): string | undefined {
  if (text.length > MAX_BYTES) { return TOO_LARGE; }
  return text.includes('\0') ? "it isn't a text file" : undefined;
}

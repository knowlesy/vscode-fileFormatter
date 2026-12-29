// The extension's settings for one file, joined with what .editorconfig asks for. .editorconfig wins.

import * as vscode from 'vscode';
import { ConfigFile, FileStyle, fileStyle, readConfigFile } from './editorconfig';
import { glob } from './glob';
import { LineEnding } from './lineendings';
import { Options } from './plan';
import { firstValid, isBoolean, isCount, isOneOf, Valid } from './values';

const MAX_CONFIG_BYTES = 200_000;

export interface Settings extends Options {
  /** The line ending to change to, 'match' to only make mixed ones match, or 'keep'. */
  lineEndings: LineEnding | 'match' | 'keep';
  maxBlankLines: number;
}

const section = (scope: vscode.ConfigurationScope): vscode.WorkspaceConfiguration => vscode.workspace.getConfiguration('simpleFileFormatter', scope);

/** One setting. A value of the wrong kind counts as the default, which can differ by language. */
export function read<T>(config: vscode.WorkspaceConfiguration, name: string, valid: Valid<T>, fallback: T): T {
  const found = config.inspect<unknown>(name);
  return firstValid([config.get<unknown>(name), found?.defaultLanguageValue, found?.defaultValue], valid, fallback);
}

export async function settingsFor(document: { uri: vscode.Uri; languageId: string }, configs?: ConfigCache): Promise<Settings> {
  const config = section(document), style = await styleFor(document.uri, configs);
  const flag = (name: string): boolean => read(config, name, isBoolean, true);
  const maxBlankLines = read(config, 'maxBlankLines', isCount(20), 1);
  const named = ({ lf: '\n', crlf: '\r\n', keep: 'keep', match: 'match' } as const)[read(config, 'lineEndings', isOneOf('match', 'lf', 'crlf', 'keep'), 'match')];
  return {
    trimTrailing: style.trimTrailing ?? flag('trimTrailingSpaces'),
    maxBlank: flag('squeezeBlankLines') ? maxBlankLines : undefined,
    maxBlankLines,
    finalNewline: style.finalNewline ?? flag('finalNewline'),
    lineEndings: style.lineEnding ?? named,
  };
}

/** When a file can be tidied without being asked. Each is a setting. */
export type Moment = 'tidyOnSave' | 'tidyOnClickOut' | 'tidyOnLeaveWindow';

export const tidiesOn = (document: vscode.TextDocument, moment: Moment): boolean => read(section(document), moment, isBoolean, false);

/** True if the settings leave out this language or path. */
export function isExcluded(uri: vscode.Uri, languageId?: string): boolean {
  const config = section({ uri, languageId: languageId ?? '' });
  if (languageId && list(config, 'excludeLanguages').includes(languageId)) { return true; }
  const path = vscode.workspace.asRelativePath(uri, false);
  return list(config, 'excludePaths').some(pattern => coversPath(pattern, path));
}

/** A pattern also covers everything inside a folder that it matches. */
export function coversPath(pattern: string, path: string): boolean {
  const matches = glob(pattern.replace(/^\.?\//, '').replace(/\/$/, '')), parts = path.split('/');
  return parts.some((_, i) => matches(parts.slice(0, i + 1).join('/')));
}

function list(config: vscode.WorkspaceConfiguration, name: string): string[] {
  const value = config.get<unknown>(name);
  return Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string' && v !== '') : [];
}

/** Keeps .editorconfig files that were already read, for work on many files. */
export type ConfigCache = Map<string, Promise<ConfigFile | undefined>>;

export async function styleFor(uri: vscode.Uri, configs: ConfigCache = new Map()): Promise<FileStyle> {
  if (uri.scheme === 'untitled') { return {}; }
  const files: { config: ConfigFile; path: string }[] = [];
  const parts = uri.path.split('/');
  for (let depth = parts.length - 1; depth > 0; depth--) {
    const folder = uri.with({ path: parts.slice(0, depth).join('/') || '/' }), key = folder.toString();
    if (!configs.has(key)) { configs.set(key, readConfig(vscode.Uri.joinPath(folder, '.editorconfig'))); }
    const config = await configs.get(key);
    if (config) { files.unshift({ config, path: parts.slice(depth).join('/') }); }
    if (config?.root) { break; }
  }
  return fileStyle(files);
}

async function readConfig(uri: vscode.Uri): Promise<ConfigFile | undefined> {
  try {
    const bytes = await vscode.workspace.fs.readFile(uri);
    return bytes.length > MAX_CONFIG_BYTES ? undefined : readConfigFile(new TextDecoder().decode(bytes));
  } catch {
    return undefined;
  }
}

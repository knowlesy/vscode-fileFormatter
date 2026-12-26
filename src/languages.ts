// Which rules apply to a file, from the language VS Code gives it and its name.

import { Protection } from './guard';
import { scanDockerfile, scanFree, scanMakefile, scanValues } from './linerules';
import { scanMarkdown } from './markdown';
import { scanMarkup } from './markup';
import { scanCode, Syntax } from './scanner';
import { SYNTAXES } from './syntaxes';
import { scanYaml } from './yaml';

export interface Language {
  scan: (lines: string[]) => Protection;
  /** Characters that carry a line on to the next one, or make a space after them count. */
  continuation: string;
  /** Comments at the top of the file can mean something, such as a licence or a setting for a tool. */
  headComments?: boolean;
  /** A comment straight above some code belongs to it, so a blank line between them counts. */
  commentGaps?: boolean;
  /** Text that holds line breaks reads the same with any line ending. */
  anyLineEnding?: boolean;
  /** The language only works with this line ending. */
  onlyLineEnding?: '\n' | '\r\n';
  /** Why indentation can't be converted, or 'multiples' when only exact multiples of the tab size can become tabs. */
  indentation?: 'multiples' | string;
}

/** 'end' files only ever get a missing line break at the end. 'never' files aren't touched. */
export type Rules = Language | 'end' | 'never';

const code = (syntax: Syntax, more: Partial<Language> = {}): Language => ({ scan: lines => scanCode(lines, syntax), continuation: '\\', headComments: true, ...more });
const free: Language = { scan: scanFree, continuation: '\\' };
const values = (continuation: string, onlyLineEnding?: '\r\n'): Language => ({ scan: scanValues, continuation, onlyLineEnding });
const js = code(SYNTAXES.js, { anyLineEnding: true }), ts = code(SYNTAXES.ts, { anyLineEnding: true });
const cFamily = code(SYNTAXES.c), css = code(SYNTAXES.css), scss = code(SYNTAXES.scss);
const yaml: Language = { scan: scanYaml, continuation: '\\', headComments: true, indentation: 'YAML indentation has meaning' };

const LANGUAGES: Record<string, Rules> = {
  plaintext: free, json: free, jsonc: free, jsonl: free, ignore: free,
  javascript: js, javascriptreact: js, typescript: ts, typescriptreact: js,
  css, scss, less: scss,
  c: cFamily, cpp: cFamily, 'objective-c': cFamily, 'objective-cpp': cFamily,
  csharp: code(SYNTAXES.csharp),
  java: code(SYNTAXES.java, { anyLineEnding: true }),
  swift: code(SYNTAXES.swift),
  go: code(SYNTAXES.go, { anyLineEnding: true, commentGaps: true }),
  rust: code(SYNTAXES.rust),
  python: code(SYNTAXES.python, { anyLineEnding: true, indentation: 'multiples' }),
  ruby: code(SYNTAXES.ruby),
  shellscript: code(SYNTAXES.shell, { onlyLineEnding: '\n' }),
  powershell: code(SYNTAXES.powershell, { continuation: '`\\' }),
  sql: code(SYNTAXES.sql),
  toml: code(SYNTAXES.toml),
  html: { scan: lines => scanMarkup(lines, false), continuation: '' },
  xml: { scan: lines => scanMarkup(lines, true), continuation: '' }, xsl: { scan: lines => scanMarkup(lines, true), continuation: '' },
  yaml, dockercompose: yaml, 'github-actions-workflow': yaml,
  markdown: { scan: scanMarkdown, continuation: '\\', indentation: 'Markdown indentation has meaning' },
  makefile: { scan: scanMakefile, continuation: '\\', onlyLineEnding: '\n', indentation: 'Make needs its tabs' },
  dockerfile: { scan: scanDockerfile, continuation: '\\`', headComments: true, onlyLineEnding: '\n' },
  ini: values('\\'), properties: values('\\'), bat: values('^\\', '\r\n'),
};

/** Templates copy their line breaks to the output, so even the end of the file counts. */
const TEMPLATE = /handlebars|mustache|jinja|django|erb|ejs|razor|twig|liquid|blade|php|velocity|smarty|helm|gotmpl/i;
const PATCH = /\.(diff|patch|rej)$/i;
const BY_EXTENSION: Record<string, string> = { toml: 'toml', txt: 'plaintext', text: 'plaintext', yml: 'yaml' };

export const isPatch = (languageId: string, fileName: string): boolean => languageId === 'diff' || PATCH.test(fileName);

export function rulesFor(languageId: string, fileName: string): Rules {
  if (isPatch(languageId, fileName) || TEMPLATE.test(languageId)) { return 'never'; }
  if (languageId !== 'plaintext') { return Object.hasOwn(LANGUAGES, languageId) ? LANGUAGES[languageId] : 'end'; }
  // VS Code calls every file it doesn't know plain text, so an unknown extension isn't proof that it is.
  const extension = /[^/]\.([^./]+)$/.exec(fileName)?.[1].toLowerCase();
  if (extension === undefined) { return free; }
  return Object.hasOwn(BY_EXTENSION, extension) ? LANGUAGES[BY_EXTENSION[extension]] : 'end';
}

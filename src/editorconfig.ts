// Reads .editorconfig files (https://spec.editorconfig.org).

import { glob, Matcher } from './glob';

/** What .editorconfig asks for in one file. Anything it doesn't mention is left out. */
export interface FileStyle { trimTrailing?: boolean; finalNewline?: boolean; lineEnding?: '\n' | '\r\n'; tabSize?: number }

export interface ConfigFile { root: boolean; sections: { matches: Matcher; pairs: [string, string][] }[] }

export function readConfigFile(text: string): ConfigFile {
  const file: ConfigFile = { root: false, sections: [] };
  for (const raw of text.replace(/^\ufeff/, '').split(/\r?\n/)) {
    const line = raw.trim(), equals = line.indexOf('=');
    if (line === '' || line[0] === '#' || line[0] === ';') { continue; }
    if (line[0] === '[' && line.endsWith(']')) {
      file.sections.push({ matches: sectionMatcher(line.slice(1, -1)), pairs: [] });
    } else if (equals > 0) {
      const key = line.slice(0, equals).trim().toLowerCase(), value = line.slice(equals + 1).trim().toLowerCase();
      if (file.sections.length) { file.sections[file.sections.length - 1].pairs.push([key, value]); } else if (key === 'root') { file.root = value === 'true'; }
    }
  }
  return file;
}

function sectionMatcher(name: string): Matcher {
  if (!name.replace(/\[[^\]]*\]/g, '').includes('/')) { return glob(`**/${name}`); }
  return glob(name.startsWith('/') ? name.slice(1) : name);
}

/** Combines the files that apply to a path, given from the top folder down. Each path is relative to its file's folder. */
export function fileStyle(files: { config: ConfigFile; path: string }[]): FileStyle {
  const pairs = new Map(files.flatMap(({ config, path }) => config.sections.filter(s => s.matches(path)).flatMap(s => s.pairs)));
  const yesNo = (key: string): boolean | undefined => ({ true: true, false: false } as Record<string, boolean>)[pairs.get(key) ?? ''];
  const size = (key: string): number | undefined => (/^[1-9]\d?$/.test(pairs.get(key) ?? '') ? Number(pairs.get(key)) : undefined);
  return {
    trimTrailing: yesNo('trim_trailing_whitespace'),
    finalNewline: yesNo('insert_final_newline'),
    lineEnding: ({ lf: '\n', crlf: '\r\n' } as const)[pairs.get('end_of_line') as 'lf' | 'crlf'],
    tabSize: size('tab_width') ?? size('indent_size'),
  };
}

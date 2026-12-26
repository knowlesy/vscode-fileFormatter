// Patterns, .gitignore, .editorconfig and the folder walk.

import { strict as assert } from 'node:assert';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileStyle, FileStyle, readConfigFile } from '../editorconfig';
import { glob } from '../glob';
import { isIgnored, readIgnoreFile } from '../ignore';
import { Entry, walk } from '../walk';

test('patterns match the paths they should', () => {
  const cases: [string, string[], string[]][] = [
    ['*.js', ['a.js', '.js'], ['a/b.js', 'a.jsx']],
    ['**/*.js', ['a.js', 'a/b/c.js'], ['a.ts']],
    ['a/**', ['a/b', 'a/b/c'], ['a', 'b/a/c']],
    ['a/**/b', ['a/b', 'a/x/b', 'a/x/y/b'], ['ab', 'a/xb']],
    ['a?c', ['abc'], ['ac', 'a/c']],
    ['[a-c]x', ['bx'], ['dx', '-x']], ['[!a-c]x', ['dx'], ['bx', '/x']], ['[]a]', [']', 'a'], ['b']],
    ['*.{js,ts}', ['a.js', 'a.ts'], ['a.{js,ts}', 'a.css']], ['{a,b{c,d}}', ['a', 'bc', 'bd'], ['b']],
    ['{a}', ['{a}'], ['a']], ['f{1..12}', ['f1', 'f12'], ['f0', 'f13', 'f']], ['\\*', ['*'], ['a']], ['a[b', ['a[b'], ['ab']], ['a.b', ['a.b'], ['axb']], ['', [''], ['a']],
  ];
  for (const [pattern, yes, no] of cases) {
    const matches = glob(pattern);
    for (const path of yes) { assert.ok(matches(path), `${pattern} should match ${path}`); }
    for (const path of no) { assert.ok(!matches(path), `${pattern} should not match ${path}`); }
  }
});

test('hostile patterns are quick', () => {
  const began = Date.now(), path = 'a'.repeat(4000);
  for (const pattern of ['*a'.repeat(500) + 'b', '**a'.repeat(300) + 'b', '**/'.repeat(300) + 'b', '{a,b}'.repeat(200), '{'.repeat(1024), '{,'.repeat(500), '['.repeat(1024), '*'.repeat(1024), 'a'.repeat(5000)]) {
    assert.equal(glob(pattern)(path), pattern === '*'.repeat(1024), pattern.slice(0, 20));
  }
  assert.ok(Date.now() - began < 3000, `${Date.now() - began} ms`);
});

test('.gitignore rules agree with Git itself', t => {
  const root = mkdtempSync(join(tmpdir(), 'ignore-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const ignore: Record<string, string> = {
    '': '# note\n*.log\n!keep.log\n/top\nbuild/\ndocs/*.txt\n**/deep\nx/**/y\nspace\\ \ntrail   \n\\#hash\n\\!bang\nfoo**bar\n[ab].c\nq?.md\n/abs/dir/\nlast/**\n{a,b}.z\n',
    'sub/': '!*.log\nonly\n/here\n',
  };
  const paths = [
    'a.log', 'keep.log', 'sub/a.log', 'sub/deeper/b.log', 'top', 'sub/top', 'build/x', 'sub/build/y', 'build.txt', 'docs/a.txt', 'docs/b/c.txt', 'deep/a', 'p/q/deep/r', 'x/y', 'x/a/b/y', 'space ', 'space',
    'trail', '#hash', '!bang', 'fooxbar', 'foo/bar', 'a.c', 'c.c', 'q1.md', 'q12.md', 'abs/dir/a', 'p/abs/dir/a', 'last/a/b', 'last2', 'a.z', '{a,b}.z', 'only', 'sub/only', 'sub/n/only', 'sub/here', 'sub/n/here', '# note',
  ];
  execFileSync('git', ['init', '-q', root]);
  for (const [folder, text] of Object.entries(ignore)) { mkdirSync(join(root, folder), { recursive: true }); writeFileSync(join(root, folder, '.gitignore'), text); }
  for (const path of paths) {
    if (path === 'x/y' || path === 'foo/bar') { continue; }
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), '');
  }
  let ignored = '';
  // Git exits with 1 when it ignores none of them.
  try { ignored = execFileSync('git', ['-c', 'core.excludesFile=', '-C', root, 'check-ignore', '--no-index', '-z', '--stdin'], { input: paths.join('\0') }).toString(); } catch (e) { assert.equal((e as { status: number }).status, 1); }
  const expected = new Set(ignored.split('\0').filter(Boolean));
  assert.ok(expected.size > 15);
  const files = Object.entries(ignore).map(([folder, text]) => readIgnoreFile(folder, text));
  for (const path of paths) {
    const parts = path.split('/');
    // Like the walk: a file in an ignored folder is ignored too.
    const mine = parts.some((_, i) => isIgnored(parts.slice(0, i + 1).join('/'), i < parts.length - 1, files.filter(f => path.startsWith(f.folder))));
    assert.equal(mine, expected.has(path), path);
  }
});

const style = (text: string, path: string): FileStyle => fileStyle([{ config: readConfigFile(text), path }]);

test('.editorconfig settings are read', () => {
  const text = '\ufeff; note\nroot = TRUE\nindent_size = 9\n\n[*]\nTrim_Trailing_Whitespace = True\r\ninsert_final_newline=false\nend_of_line = crlf\nindent_style = tab\nindent_size = tab\ntab_width = 8\n[*.md]\ntrim_trailing_whitespace = unset\n';
  assert.equal(readConfigFile(text).root, true);
  assert.deepEqual(style(text, 'a.js'), { trimTrailing: true, finalNewline: false, lineEnding: '\r\n', tabSize: 8 });
  assert.equal(style(text, 'a.md').trimTrailing, undefined);
  assert.deepEqual(style('[*]\nend_of_line = cr\nindent_size = 0\ninsert_final_newline = maybe\nnonsense\n[*', 'a'), { trimTrailing: undefined, finalNewline: undefined, lineEnding: undefined, tabSize: undefined });
});

test('.editorconfig sections apply to the right files, and closer files win', () => {
  const size = (section: string, path: string): boolean => style(`[${section}]\nindent_size = 3`, path).tabSize === 3;
  assert.ok(size('*.js', 'a/b.js') && size('{a.js,b.js}', 'x/b.js') && size('/a.js', 'a.js') && size('sub/*.c', 'sub/a.c') && size('sub/**.c', 'sub/x/a.c') && size('Makefile', 'x/Makefile'));
  assert.ok(!size('/a.js', 'x/a.js') && !size('sub/*.c', 'sub/x/a.c') && !size('sub/*.c', 'x/sub/a.c') && !size('sub/', 'sub/a'));
  const outer = readConfigFile('[*]\nindent_size = 2\nend_of_line = lf'), inner = readConfigFile('[*]\nindent_size = 8');
  const both = fileStyle([{ config: outer, path: 'in/a' }, { config: inner, path: 'a' }]);
  assert.deepEqual([both.tabSize, both.lineEnding], [8, '\n']);
});

const tree: Record<string, string> = {
  '.gitignore': 'out/\n*.tmp\n', 'a.ts': '', 'b.tmp': '', 'out/c.js': '', 'src/.gitignore': '!keep.tmp\n', 'src/keep.tmp': '', 'src/d.ts': '', 'src/deep/e.ts': '',
  'node_modules/f.js': '', 'src/node_modules/g.js': '', '.git/config': '', 'hide/h.ts': '', 'i.js': '',
};
const disk = {
  list: async (folder: string): Promise<Entry[]> => {
    const names = new Map<string, Entry['kind']>(folder === '' ? [['link', 'other']] : []);
    for (const path of Object.keys(tree).filter(p => p.startsWith(folder))) {
      const [name, more] = path.slice(folder.length).split('/');
      names.set(name, more === undefined ? 'file' : 'folder');
    }
    return [...names].map(([name, kind]) => ({ name, kind }));
  },
  read: async (path: string) => tree[path],
};
const options = { hidden: (path: string, siblings: Set<string>) => path === 'hide' || (path === 'i.js' && siblings.has('a.ts')), cancelled: () => false, maxFiles: 100, maxEntries: 100 };

test('the walk leaves out ignored files, hidden files, links, .git and node_modules', async () => {
  assert.deepEqual(await walk(disk, '', options), { files: ['.gitignore', 'a.ts', 'src/.gitignore', 'src/d.ts', 'src/deep/e.ts', 'src/keep.tmp'], stoppedEarly: false });
  assert.deepEqual((await walk(disk, 'src/', options)).files, ['src/.gitignore', 'src/d.ts', 'src/deep/e.ts', 'src/keep.tmp']);
});

test('a .gitignore above the chosen folder still counts', async () => {
  const files: Record<string, string> = { '.gitignore': '*.tmp', 'a/.gitignore': '*.log', 'a/b/x.tmp': '', 'a/b/x.log': '', 'a/b/x.ts': '' };
  const list = async (folder: string): Promise<Entry[]> => Object.keys(files).filter(p => p.startsWith(folder)).map(p => ({ name: p.slice(folder.length), kind: 'file' as const }));
  assert.deepEqual((await walk({ list, read: async p => files[p] }, 'a/b/', options)).files, ['a/b/x.ts']);
});

test('the walk stops at its limits and when cancelled', async () => {
  assert.deepEqual(await walk(disk, '', { ...options, maxFiles: 2 }), { files: ['.gitignore', 'a.ts'], stoppedEarly: true });
  assert.equal((await walk(disk, '', { ...options, maxFiles: 6 })).stoppedEarly, false);
  assert.equal((await walk(disk, '', { ...options, maxEntries: 3 })).stoppedEarly, true);
  assert.deepEqual((await walk(disk, '', { ...options, cancelled: () => true })).files, []);
});

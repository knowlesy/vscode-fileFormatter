import { strict as assert } from 'node:assert';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { afterClick, afterShow, DOUBLE_CLICK_MS, DoubleClick, findHidden, labelledByVsCode, MAX_HIDDEN } from '../hidden';
import { rulesFor } from '../languages';
import { hasMixedEndings, lineEndingRefusal } from '../lineendings';
import { protect } from '../protect';
import { describeChanges, describeKept } from '../summary';
import { splitLines } from '../text';
import { planFor } from './helpers';

const ROOT = join(__dirname, '..', '..');

test('hidden characters are found, and joiners that emoji need are not', () => {
  assert.deepEqual(findHidden(['a\u200bb', '', '\u00a0x\ufeff']), [
    { line: 0, char: 1, name: 'Zero-width space', code: 'U+200B', replacement: '' },
    { line: 2, char: 0, name: 'Non-breaking space', code: 'U+00A0', replacement: ' ' },
    { line: 2, char: 2, name: 'Byte order mark inside the file', code: 'U+FEFF', replacement: '' },
  ]);
  assert.deepEqual(findHidden(['plain \t text', '\u{1f468}\u200d\u{1f4bb}', 'می\u200cخواهم']), []);
  assert.equal(findHidden(['\u202e'.repeat(5000)]).length, MAX_HIDDEN + 1);
});

test('mixed line endings are noticed', () => {
  assert.ok(hasMixedEndings('a\r\nb\n') && hasMixedEndings('a\rb\n'));
  assert.ok(!hasMixedEndings('a\r\nb\r\n') && !hasMixedEndings('a\n\nb') && !hasMixedEndings('a'));
});

test('line endings stay when they count', () => {
  const refusal = (text: string, language: string, wanted: '\n' | '\r\n'): string | undefined => {
    const lines = splitLines(text), rules = rulesFor(language, 'file');
    assert.ok(rules !== 'never');
    return lineEndingRefusal(lines, rules, protect(lines, rules), wanted);
  };
  assert.equal(refusal('a = """\n"""\n', 'python', '\r\n'), undefined);
  assert.equal(refusal('a = 1;\n', 'csharp', '\r\n'), undefined);
  assert.match(refusal('a = @"\n";\n', 'csharp', '\r\n')!, /multi-line string/);
  assert.match(refusal('a\n', 'shellscript', '\r\n')!, /needs LF/);
  assert.equal(refusal('a\r\n', 'shellscript', '\n'), undefined);
  assert.match(refusal('#!/usr/bin/env node\n', 'javascript', '\r\n')!, /needs LF/);
  assert.match(refusal('a\r\n', 'bat', '\n')!, /needs CRLF/);
  assert.ok(refusal('a\n', 'haskell', '\r\n') && refusal('a = "\n', 'python', '\r\n'));
});

test('messages read well', () => {
  assert.equal(describeChanges({}), 'Nothing to change.');
  assert.equal(describeChanges({ trimmed: 1 }), 'Trimmed 1 line.');
  assert.equal(describeChanges({ removed: 2, trimmed: 1200, addedNewline: true, lineEnding: '\n' }), 'Removed 2 blank lines, trimmed 1,200 lines, added a line break at the end and changed line endings to LF.');
  assert.equal(describeKept([]), '');
  assert.equal(describeKept([{ line: 4, reason: 'inside a heredoc' }]), 'Left alone: 1 line inside a heredoc (line 5).');
  assert.equal(describeKept('abcde'.split('').map((reason, line) => ({ line, reason }))), 'Left alone: 1 line a (line 1), 1 line b (line 2), 1 line c (line 3) and 2 other kinds.');
});

test('the largest file allowed is handled quickly, whatever is in it', () => {
  const size = 5_000_000, fill = (part: string): string => part.repeat(Math.floor(size / part.length));
  // Lines just short enough to be checked.
  const wide = (part: string): string => `${part.repeat(Math.floor(19_900 / part.length))}\n`.repeat(250);
  const samples: [string, string][] = [
    ['plaintext', fill('word  \n\n\n')], ['plaintext', `a${' '.repeat(size)}b`], ['typescript', fill('const a = `b ${c} d`; // e\n')], ['typescript', wide('(/a[')], ['typescript', wide('}/ ')], ['typescriptreact', wide("<p>it's</p> ")], ['typescriptreact', wide('a="')],
    ['python', fill('a = """b\n\n"""  \n')], ['ruby', wide('a << B ')], ['ruby', wide('a /b ')], ['ruby', fill('a = %w[b] / c ? d : e\n')], ['shellscript', fill('a "$(b ${c} `d`)" # e\n')], ['shellscript', wide('((')], ['shellscript', wide('$((a << b)) ')], ['cpp', wide("1'0 R")], ['cpp', wide('  #')],
    ['markdown', fill('- a `b\n  \n')], ['markdown', wide('> ')], ['markdown', wide('- ')], ['markdown', wide('<pre> ')], ['markdown', wide('`')], ['yaml', fill('- a: "b"\n  c: [d, e]\n')], ['yaml', wide('- ')], ['yaml', `[${wide('  ')}a]`], ['yaml', wide('a: ')], ['html', fill('<p a="b">c</p>\n')], ['html', wide('<')], ['html', wide('<!-')], ['html', wide('<a b=')], ['html', wide('<pre>')],
    ['xml', fill('<a>\n\n</a> ')], ['sql', wide("select 'a' $b ")], ['sql', wide('# ')], ['dockerfile', fill('RUN <<A <<B\n')], ['ini', fill(' a\n\n')], ['go', fill('// a\n\n')],
    ['terraform', fill('a = "${b}" # c\n')], ['groovy', wide('a /b ')], ['groovy', wide('a = /')], ['puppet', wide('@(a) ')], ['puppet', wide('} /')], ['caddyfile', wide('a <<b ')], ['cue', wide('@a(')], ['cue', wide('#')],
    ['nix', wide("a' ''")], ['just', fill('a:\n  b\n\n')], ['just', wide('a ')], ['json', fill('"a\n\n",')], ['json', `"${'\\"'.repeat(size / 2)}"`], ['dotenv', fill('A="b\n\n"\n')], ['dotenv', wide('a ')], ['rego', wide('$"{')], ['jsonnet', wide('|||')], ['yaml', wide('{{ ')],
  ];
  for (const [language, text] of samples) {
    const began = Date.now();
    planFor(text, language);
    assert.ok(Date.now() - began < 4000, `${language} ${JSON.stringify(text.slice(0, 20))}: ${Date.now() - began} ms`);
  }
});

test('the manifest, the code and the README agree', () => {
  const read = (path: string): string => readFileSync(join(ROOT, path), 'utf8'), manifest = JSON.parse(read('package.json'));
  const source = readdirSync(join(ROOT, 'src')).filter(f => f.endsWith('.ts')).map(f => read(`src/${f}`)).join('\n'), readme = read('README.md');
  for (const { command, title } of manifest.contributes.commands) {
    assert.ok(source.includes(`command('${command.split('.')[1]}'`), `${command} is registered`);
    if (title !== 'Show Menu') { assert.ok(readme.includes(title.replace('...', '')), `${title} is in the README`); }
  }
  for (const [key, { default: value, description, markdownDescription }] of manifest.contributes.configuration.flatMap((section: any) => Object.entries<any>(section.properties))) {
    assert.ok(source.includes(`'${key.split('.')[1]}'`), `${key} is used`);
    assert.ok(description ?? markdownDescription);
    assert.ok(readme.includes(`| \`${key}\` | \`${JSON.stringify(value).replace(/^"|"$/g, '')}\` |`), `${key} is in the README with its default`);
  }
  assert.doesNotMatch(JSON.stringify(manifest) + readme, /\bnative/i);
});

test('two clicks close together count as a double click, and a third starts again', () => {
  const clicks = new DoubleClick();
  assert.equal(clicks.isSecond(1000), false);
  assert.equal(clicks.isSecond(1000 + DOUBLE_CLICK_MS), true);
  assert.equal(clicks.isSecond(1001 + DOUBLE_CLICK_MS), false);
  assert.equal(clicks.isSecond(1002 + 2 * DOUBLE_CLICK_MS), false);
});

test('one click turns hidden characters on in this file or off, two turn them on everywhere', () => {
  assert.equal(afterClick('off', false), 'file');
  assert.equal(afterClick('file', false), 'off');
  assert.equal(afterClick('always', false), 'off');
  for (const shown of ['off', 'file', 'always'] as const) { assert.equal(afterClick(shown, true), 'always'); }
});

test('Show Hidden Characters only ever turns them on', () => {
  assert.equal(afterShow('off'), 'file');
  assert.equal(afterShow('file'), 'file');
  assert.equal(afterShow('always'), 'always');
});

test('characters VS Code writes out itself are told apart', () => {
  assert.deepEqual(findHidden(['\u200b\u200e\u202e\u2066\ufeff\u00a0']).map(labelledByVsCode), [false, true, true, true, false, false]);
});

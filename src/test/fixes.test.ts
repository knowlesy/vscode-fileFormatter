// One test or more for each fault found by trying to break the first build.

import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { findHidden, labelledByVsCode } from '../hidden';
import { rulesFor } from '../languages';
import { rewrite } from '../rewrite';
import { plainName } from '../summary';
import { firstValid, isBoolean, isCount, isOneOf } from '../values';
import { planFor, run, unsure } from './helpers';

/** A template string with spaces and blank lines that count. */
const TEXT = 'export const sql = `\n  SELECT 1;   \n\n\n\n  -- end\n`;\n';
const untouched = (language: string, source: string, name?: string): void => {
  assert.deepEqual(planFor(source, language, undefined, undefined, name).edits, [], JSON.stringify(source));
};

test('comment marks and quotes in the text of a JSX element are only text', () => {
  for (const inside of ['Files match src/*', '// not a comment', '/* open', "Don't", "the '90s", 'a " quote', 'a ` tick', 'http://x `y`', '<b>/*</b> and <br/> more /*', '{a < b ? <i>/*</i> : null} /*', '{/* note */}\n  // text `']) {
    const element = `const a = <p>${inside}</p>;\n`;
    assert.equal(unsure(element, 'typescriptreact'), undefined, inside);
    untouched('typescriptreact', `${element}${TEXT}{\n  /* footer */\n}\n`);
  }
  untouched('javascript', `const a = <>/*</>;\n${TEXT}/* end */\n`);
  untouched('javascriptreact', `return (\n  <List<string> title="/*" render={(x) => <li key={x}>/* {x}</li>} icon=<b/> />\n);\n${TEXT}`);
});

test('a < that compares or starts a type is not an element', () => {
  for (const source of ['if (a < b) { f(); }\n', 'const f = <T,>(a: T) => a;\n', 'const f = <T extends object>(a: T) => a;\n', 'type F = <T>(a: T) => T;\n', 'const a = useState<Array<string>>([]);\n']) {
    assert.equal(unsure(source, 'typescriptreact'), undefined, source);
    untouched('typescriptreact', source + TEXT);
  }
  untouched('typescriptreact', `foo()\n<p>/*</p>\n${TEXT}/* end */\n`);
  assert.match(unsure('a = b </p>/*', 'typescriptreact')!, /plain text/);
});

test('a regular expression may follow < and >', () => {
  for (const source of ['x > /`/.source.length;\n', 'x < /`/.source.length;\n']) {
    untouched('typescript', source + TEXT);
    untouched('javascript', source + TEXT);
  }
});

test('only known names without an extension are free text', () => {
  for (const name of ['/w/BUILD', '/w/Tiltfile', '/w/Snakefile', '/w/CMakeLists.txt', '/w/meson_options.txt', '/w/.editorconfig']) {
    assert.equal(rulesFor('plaintext', name), 'end', name);
  }
  for (const name of ['/w/README', '/w/LICENSE', '/w/notes.txt', '/w/requirements.txt', 'Untitled-1']) {
    assert.notEqual(rulesFor('plaintext', name), 'end', name);
  }
  assert.equal(run('x = """\n  a  \n\n\n\nb\n"""', 'plaintext', undefined, undefined, '/w/BUILD'), 'x = """\n  a  \n\n\n\nb\n"""\n');
});

test('words before define do not hide it', () => {
  for (const before of ['private ', 'override private ', 'unexport\t', 'export  override private ']) {
    untouched('makefile', `${before}define V\nx  \n\n\n\ny\nendef\n`);
  }
});

test('<!--> is a whole comment in HTML', () => {
  for (const comment of ['<!-->', '<!--->', '<!-- x --!>']) {
    untouched('html', `${comment}<pre>\na  \n\n\n\nb\n</pre>\n<!-- -->\n`);
  }
});

test('an XML element with only comments and blank lines keeps them', () => {
  untouched('xml', '<r>\n  <a>\n\n\n\n<!-- c -->\n\n\n\n</a>\n</r>\n');
  assert.equal(run('<r>\n\n\n\n<!-- c -->\n\n\n\n<a/>\n</r>\n', 'xml'), '<r>\n\n<!-- c -->\n\n<a/>\n</r>\n');
});

test('a heredoc with something joined to its name is left alone', () => {
  assert.match(unsure('RUN <<EOF>file\na\n\n\n\nb\nEOF\n', 'dockerfile')!, /joined/);
  assert.match(unsure('RUN <<"EOF">file\na\nEOF\n', 'dockerfile')!, /joined/);
  assert.equal(unsure('RUN <<EOF >file\na\nEOF\nRUN echo $((1 <<2));\n', 'dockerfile'), undefined);
});

test('the direction mark and the narrow space are found', () => {
  const found = findHidden(['a\u061cb\u202fc\u3000d']);
  assert.deepEqual(found.map(h => [h.code, h.replacement]), [['U+061C', ''], ['U+202F', ' ']]);
  assert.ok(labelledByVsCode(found[0]) && !labelledByVsCode(found[1]));
});

test('a setting of the wrong kind falls back to its default', () => {
  assert.equal(firstValid(['two', undefined, 2], isCount(20), 1), 2);
  assert.equal(firstValid([-1, 99, 1.5, '3'], isCount(20), 1), 1);
  assert.equal(firstValid([0], isCount(20), 1), 0);
  assert.equal(firstValid(['false', false], isBoolean, true), false);
  assert.equal(firstValid(['true'], isBoolean, false), false);
  assert.equal(firstValid(['constructor'], isOneOf('lf', 'keep'), 'keep'), 'keep');
});

test('a name cannot put a link in a message', () => {
  const links = /\[([^\]]+)\]\(((?:https?:\/\/|command:|file:)[^)\s]+)\)/i;
  assert.ok(!links.test(plainName('[Run me](command:workbench.action.quit)')));
  assert.equal(plainName('src (old) [1]'), 'src (old) [1]');
});

test('the text written to disk is the file with only the tidy changes', () => {
  const trim = [{ start: 1, end: 3, text: '' }, { start: 7, end: 7, text: '\n' }];
  assert.equal(rewrite('a  \r\nb', 'a  \r\nb', [{ start: 1, end: 3, text: '' }], '\r\n'), 'a\r\nb');
  assert.equal(rewrite('\ufeffa  \nbcd', 'a  \nbcd', trim, '\n'), '\ufeffa\nbcd\n');
  assert.equal(rewrite('changed', 'a  \nbcd', trim, '\n'), undefined);
});

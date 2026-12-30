import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { plan } from '../plan';
import { applyEdits, planFor, REMOVE_ALL, run, TIDY } from './helpers';

test('tidies the usual things in one go', () => {
  assert.equal(run('a  \n\n\n\nb\t\n\n\n', 'plaintext'), 'a\n\nb\n');
});

test('a tidy file needs no edits', () => {
  for (const text of ['', 'a\n', 'a\n\nb\n', '\n']) { assert.deepEqual(planFor(text, 'plaintext').edits, [], JSON.stringify(text)); }
});

test('removes every blank line, and nothing else', () => {
  assert.equal(run('\n\na  \n \t\nb\n\n', 'plaintext', REMOVE_ALL), 'a  \nb\n');
  assert.equal(run('\n \n', 'plaintext', REMOVE_ALL), '');
});

test('squeezes to the number asked for', () => {
  const text = 'a\n\n\n\n\nb\n';
  assert.equal(run(text, 'plaintext', { ...REMOVE_ALL, maxBlank: 3 }), 'a\n\n\n\nb\n');
  assert.equal(run(text, 'plaintext', { ...REMOVE_ALL, maxBlank: 4 }), text);
  assert.equal(run(text, 'plaintext', { ...REMOVE_ALL, maxBlank: undefined }), text);
});

test('each part can be switched off', () => {
  const text = 'a \n\n\nb';
  assert.equal(run(text, 'plaintext', { ...TIDY, trimTrailing: false }), 'a \n\nb\n');
  assert.equal(run(text, 'plaintext', { ...TIDY, maxBlank: undefined }), 'a\n\n\nb\n');
  assert.equal(run(text, 'plaintext', { ...TIDY, finalNewline: false }), 'a\n\nb');
  assert.equal(run('a\n\n\n', 'plaintext', { ...TIDY, finalNewline: false }), 'a\n\n');
});

test('the end of the file gets exactly one line break', () => {
  assert.equal(run('a', 'plaintext'), 'a\n');
  assert.equal(run('a  ', 'plaintext'), 'a\n');
  assert.equal(run('a\n   ', 'plaintext'), 'a\n');
  assert.equal(run('a\n\n\n   ', 'plaintext'), 'a\n');
  assert.equal(run('a\n', 'plaintext', { ...TIDY, maxBlank: undefined }), 'a\n');
});

test('an empty file and a single space stay small', () => {
  assert.equal(run('', 'plaintext'), '');
  assert.equal(run(' ', 'plaintext'), '');
});

test('only spaces and tabs count as space', () => {
  const text = 'a\u00a0\n\u3000\n\f\n\u00a0\nb\n';
  assert.deepEqual(planFor(text, 'plaintext', REMOVE_ALL).edits, []);
  assert.deepEqual(planFor(text, 'plaintext').edits, []);
});

test('a selection limits what changes, but the whole file is read', () => {
  const text = 'a  \n\n\nb  \n\n\nc  ';
  assert.equal(run(text, 'plaintext', TIDY, [{ first: 0, last: 2 }]), 'a\n\nb  \n\n\nc  ');
  assert.equal(run(text, 'plaintext', REMOVE_ALL, [{ first: 4, last: 5 }]), 'a  \n\n\nb  \nc  ');
  assert.equal(run(text, 'plaintext', REMOVE_ALL, [{ first: 1, last: 1 }, { first: 4, last: 4 }]), 'a  \n\nb  \n\nc  ');
  const code = 'x = """\n\n\n  \n"""\n';
  assert.equal(run(code, 'python', REMOVE_ALL, [{ first: 1, last: 3 }]), code);
});

test('edits touch only what changes, never overlap, and are in order', () => {
  const { edits } = planFor('same\na  \n\n\n\nb  ', 'plaintext');
  assert.deepEqual(edits, [
    { startLine: 1, startChar: 1, endLine: 1, endChar: 3, text: '' },
    { startLine: 3, startChar: 0, endLine: 5, endChar: 0, text: '' },
    { startLine: 5, startChar: 1, endLine: 5, endChar: 3, text: '\n' },
  ]);
});

test('without protection, everything goes', () => {
  const lines = ['x = """', '', ' ', '"""'];
  assert.deepEqual(applyEdits(lines, plan(lines, undefined, REMOVE_ALL).edits), ['x = """', '"""']);
});

test('the result says what changed and what was left alone', () => {
  const { trimmed, removed, addedNewline, kept } = planFor('a = 1  \n\n\n\nb = """x  \n\n\n"""', 'python');
  assert.deepEqual([trimmed, removed, addedNewline], [1, 2, true]);
  assert.deepEqual(kept, [
    { line: 2, reason: 'inside a multi-line string' },
    { line: 4, reason: 'inside a multi-line string' },
  ]);
});

test('kept lines are counted as they are after tidying, so that a message points at the right place', () => {
  const text = 'a;\n\n\n\n\nb = `x  \n\n\n`;\n', { kept } = planFor(text, 'typescript'), after = run(text, 'typescript').split('\n');
  assert.equal(kept[0].line, 2);
  assert.equal(after[kept[0].line], 'b = `x  ');
});

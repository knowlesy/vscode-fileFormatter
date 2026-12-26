import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { IndentPlan, planIndent } from '../indent';
import { rulesFor } from '../languages';
import { LineRange } from '../plan';
import { protect } from '../protect';
import { splitLines } from '../text';
import { applyEdits } from './helpers';

function planFor(text: string, language: string, to: 'tabs' | 'spaces', size = 4, ranges?: LineRange[]): IndentPlan {
  const lines = splitLines(text), rules = rulesFor(language, 'file');
  assert.ok(rules !== 'never');
  return planIndent(lines, protect(lines, rules), rules, to, size, ranges);
}

function convert(text: string, language: string, to: 'tabs' | 'spaces', size = 4, ranges?: LineRange[]): string {
  const { edits, refused } = planFor(text, language, to, size, ranges);
  assert.equal(refused, undefined);
  return applyEdits(splitLines(text), edits).join('\n');
}

test('tabs become spaces up to the next tab stop, and only at the start of a line', () => {
  assert.equal(convert('\ta\tb\n  \tc\n\t  d\n', 'typescript', 'spaces'), '    a\tb\n    c\n      d\n');
  assert.equal(convert('\ta\n', 'typescript', 'spaces', 2), '  a\n');
});

test('spaces become as many tabs as fit, and the rest stays', () => {
  assert.equal(convert('    a\n      b\n  \tc\n   d\n', 'typescript', 'tabs'), '\ta\n\t  b\n\tc\n   d\n');
});

test('protected text and blank lines keep their indentation', () => {
  assert.equal(convert('\ta = `\n\tb\n\t`;\n\t\n\tc\n', 'typescript', 'spaces'), '    a = `\n\tb\n\t`;\n\t\n    c\n');
  assert.equal(convert('if a; then\n\tcat <<-X\n\tb\n\tX\nfi\n', 'shellscript', 'spaces'), 'if a; then\n    cat <<-X\n\tb\n\tX\nfi\n');
  assert.equal(planFor('a = `\n\tb`;\n', 'typescript', 'spaces').kept.length, 1);
});

test('only the selected lines change', () => {
  assert.equal(convert('\ta\n\tb\n\tc\n', 'typescript', 'spaces', 4, [{ first: 1, last: 1 }]), '\ta\n    b\n\tc\n');
});

test('files where indentation has meaning are refused, with a reason', () => {
  for (const language of ['makefile', 'yaml', 'markdown', 'haskell']) {
    assert.ok(planFor('a:\n\tb\n', language, 'spaces').refused, language);
  }
  assert.match(planFor('a = `x', 'typescript', 'spaces').refused!, /never closes/);
});

test('Python only gets tabs when every level is a whole number of tabs', () => {
  assert.equal(convert('if a:\n    b\n', 'python', 'tabs'), 'if a:\n\tb\n');
  assert.match(planFor('if a:\n  b\n  if c:\n    d\n', 'python', 'tabs').refused!, /line 2/);
  assert.equal(convert('if a:\n\tb\n', 'python', 'spaces'), 'if a:\n    b\n');
});

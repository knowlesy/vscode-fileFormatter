import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { keepLines, moved } from '../cursor';
import { rulesFor } from '../languages';
import { Edit, plan } from '../plan';
import { protect } from '../protect';
import { splitLines } from '../text';
import { applyEdits, random, TIDY } from './helpers';

function tidyAround(text: string, ...rows: number[]): { after: string[]; edits: Edit[] } {
  const lines = splitLines(text), rules = rulesFor('plaintext', 'x.txt');
  assert.ok(rules !== 'never');
  const protection = protect(lines, rules);
  keepLines(lines, protection, rows);
  const { edits } = plan(lines, protection, TIDY);
  return { after: applyEdits(lines, edits), edits };
}

test('the line with the cursor and the blank lines around it stay', () => {
  assert.equal(tidyAround('a  \nb  \n\n\n\nc  \n', 1).after.join('\n'), 'a\nb  \n\nc\n');
  assert.equal(tidyAround('a  \n\n  \n\nc\n\n\n\nd\n', 2).after.join('\n'), 'a\n\n  \n\nc\n\nd\n');
  // The cursor is on the last line, after some new blank lines.
  assert.equal(tidyAround('a  \n\n\n\n', 4).after.join('\n'), 'a\n\n\n\n');
  assert.equal(tidyAround('a  \nb  ', 1).after.join('\n'), 'a\nb  ');
  assert.equal(tidyAround('a  \nb  ', 0).after.join('\n'), 'a  \nb\n');
});

test('a cursor moves with its text', () => {
  const asVSCode = (edits: Edit[]): Parameters<typeof moved>[1] => edits.map(e => ({ range: { start: { line: e.startLine, character: e.startChar }, end: { line: e.endLine, character: e.endChar } }, newText: e.text }));
  for (let seed = 1; seed <= 300; seed++) {
    const r = random(seed), lines = Array.from({ length: 2 + r(20) }, (_, i) => ['', '  ', `line ${i}`, `line ${i}  `][r(4)]), line = r(lines.length), character = r(lines[line].length + 1);
    const { after, edits } = tidyAround(lines.join('\n'), line), at = moved({ line, character }, asVSCode(edits));
    assert.equal(at.character, character);
    assert.equal(after[at.line], lines[line], `seed ${seed}`);
    assert.deepEqual(after.slice(at.line + 1).filter(l => l.trim()).length, lines.slice(line + 1).filter(l => l.trim()).length);
  }
  assert.deepEqual(moved({ line: 0, character: 5 }, asVSCode([{ startLine: 0, startChar: 1, endLine: 0, endChar: 3, text: '' }])), { line: 0, character: 3 });
});

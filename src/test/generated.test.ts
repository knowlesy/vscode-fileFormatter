// Builds files at random from parts whose right answer is known: code that may be tidied, and text that must survive.

import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import * as ts from 'typescript';
import { planIndent } from '../indent';
import { Language, rulesFor } from '../languages';
import { Options, plan } from '../plan';
import { protect } from '../protect';
import { isBlank, splitLines } from '../text';
import { applyEdits, random, REMOVE_ALL, TIDY } from './helpers';

interface Kind {
  code: string[];
  kept: ((body: string) => string)[];
  /** Lines left out of the text, because they would end it. */
  not?: RegExp;
}

const without = (body: string, chars: RegExp): string => body.replace(chars, '');

const KINDS: Record<string, Kind> = {
  javascript: {
    code: ['f(a / b, "`", \'"\');', '// it\'s `one', '/* a\n b */', 'if (a) {\n  g(/[`/]/g);\n}', 'const p = <p>Don\'t</p>;', 'let c = `short`;'],
    kept: [b => `const a = \`${b}\`;`, b => `h(\`\${i ? \`${b}\` : "}"}\`);`],
    not: /`|\$\{|\\/,
  },
  typescript: {
    code: ['let a: Array<string> = [];', 'type B = `a${string}`;', 'a! / 2;', '// it\'s "one'],
    kept: [b => `const a = \`${b}\` as const;`],
    not: /`|\$\{|\\/,
  },
  python: {
    code: ['a = "\'\'\'"', '# don\'t """', 'if a:\n    b = {"c": 1}', "d = '\\''"],
    kept: [b => `a = f"""${b}"""`, b => `def f():\n    r'''${b}'''`],
    not: /'''|"""|\\/,
  },
  go: { code: ["var a = '`'", 'var b = "`"', 'func c() {\n\td()\n}', '/* ` */ var e = 1'], kept: [b => `var a = \`${b}\``], not: /`/ },
  rust: {
    code: ["let a = '\"';", "fn b<'a>(c: &'a str) {}", '/* /* " */ " */', 'let d = "e";'],
    kept: [b => `let a = r#"${b}"#;`, b => `let a = "${without(b, /["\\]/g)}";`],
    not: /"#/,
  },
  csharp: {
    code: ["var a = '\"';", 'var b = $"{c["d"]} {{";', "#region Don't", '// "'],
    kept: [b => `var a = @"${b.replace(/"/g, '""')}";`, b => `var a = """"\n${b}\n"""";`],
    not: /""""/,
  },
  java: { code: ["char a = '\"';", 'String b = "\\"";', '// """'], kept: [b => `String a = """\n${without(b, /\\/g)}""";`], not: /"""/ },
  ruby: {
    code: ['a = b / 2', 'c = d =~ /["`]/', "e = ?'", '# it\'s "one', 'f = %w[a b]', 'g << H', 'i ? "a" : \'b\''],
    kept: [b => `a = <<~TEXT\n${b}\nTEXT`, b => `a = '${without(b, /['\\]/g)}'`, b => `a = %q{${without(b, /[{}\\]/g)}}`],
  },
  shellscript: {
    code: ['a=${b#"c"}', "# don't", 'if [ "$#" -gt 0 ]; then\n  d\nfi', 'e=$((1 << 2))', "f='\"'", "g=it\\'s"],
    kept: [b => `cat <<'TEXT'\n${b}\nTEXT`, b => `a='${without(b, /'/g)}'`, b => `a="$(b "${without(b, /["\\$`]/g)}")"`],
  },
  powershell: {
    code: ['$a = "`""', "# don't", '<# " #>', "$b = 'it''s'"],
    kept: [b => `$a = @"\n${b.replace(/\$\(/g, '')}\n"@`, b => `$a = '${b.replace(/'/g, "''")}'`],
  },
  sql: {
    code: ["select 'it''s';", "-- don't", "/* ' */", 'select "a";'],
    kept: [b => `select '${without(b, /['\\]/g)}';`, b => `do $x$${b}$x$;`],
  },
  toml: {
    code: ['a = "\\""', "b = '\\'", "# don't", '[c]'],
    kept: [b => `a = '''${b}'''`, b => `a = """${without(b, /["\\]/g)}"""`],
    not: /'''/,
  },
  yaml: {
    code: ['a: "b # c"', "- it's", 'c: [1, "2", {d: e}]', "# don't", 'f:\n  - g: h', 'i: http://j#k'],
    kept: [b => `a: "${without(b, /["\\]/g)}"`, b => `- a: |\n${b.split('\n').map(l => `    ${l}`).join('\n')}\n    z\n  b: c`],
  },
  markdown: {
    code: ['Text with `code`.', '# Title', '- item', '| a | b |'],
    kept: [b => `~~~js\n${b}\n~~~`, b => `<pre>\n${b}\n</pre>`],
  },
  html: {
    code: ['<p>it\'s "text"</p>', '<!-- <pre> -->', '<div\n  class="a">b</div>'],
    kept: [b => `<pre>${b}</pre>`, b => `<script>\nf(\`${b.replace(/`|\$\{|\\/g, '')}\`);\n</script>`, b => `<a title='${without(b, /'/g)}'>b</a>`],
    not: /</,
  },
  xml: {
    code: ['<a b="c"/>', '<!-- " -->', '<a>b</a>'],
    kept: [b => `<a>x${b}x</a>`, b => `<![CDATA[${b}]]>`],
    not: /</,
  },
  terraform: {
    code: ['a = "${b["c"]}" // "', "# don't", '/* " */', 'd {\n  e = "$${"\n}'],
    kept: [b => `a = <<TEXT\n${b}\nTEXT`, b => `a = [<<-TEXT\n${b}\n    TEXT\n]`],
  },
  bicep: {
    code: ["var a = 'b\\'c'", "// don't", "var d = '${e ? 'f' : 'g'}'"],
    kept: [b => `var a = '''${b}'''`, b => `var a = $'''${b}'''`],
    not: /'''|\$/,
  },
  groovy: {
    code: ["a = 'b\\'c'", "// don't", 'd = e =~ /["\']/', 'f = g / 2', 'h = "${i["j"]}"'],
    kept: [b => `a = """${b}"""`, b => `sh '''\n${b}'''`],
    not: /'''|"""|\\/,
  },
  puppet: {
    code: ['$a = "b\\"c"', "# don't", 'if $d =~ /["\']/ { }', '$e = $f / 2'],
    kept: [b => `$a = @(END)\n${b}\n| END`, b => `$a = '${without(b, /['\\]/g)}'`],
  },
  nginx: { code: ['a b;', "# don't", 'location ~ a"b {\n  c d;\n}'], kept: [b => `return 200 "${without(b, /["\\]/g)}";`] },
  caddyfile: { code: ['a b', "# don't", 'c d"e'], kept: [b => `respond \`${without(b, /`/g)}\``, b => `respond <<HTML\n${b}\n  HTML 200`] },
  rego: { code: ['a := $"b {c["d"]}"', "# don't", 'e := "\\""'], kept: [b => `a := \`${without(b, /`/g)}\``] },
  jsonnet: {
    code: ['local a = "\'";', "// don't", '# "', 'local b = c / 2;'],
    kept: [b => `local a = |||\n  x\n${b.split('\n').map(l => `  ${l}`).join('\n')}\n|||;`, b => `local a = @'${b.replace(/'/g, "\'\'")}';`],
  },
  cue: { code: ['a: "\\(b["c"])"', "// don't", 'c: \'"\''], kept: [b => `a: #"""\n${b}\n"""#`, b => `a: '''\n${without(b, /\\/g)}\n\t'''`], not: /^\s*'''/ },
  nix: { code: ["a' = b;", "# don't", '/* " */ c = 1;', 'd = "e${f "g"}";'], kept: [b => `a = ''\n${b}\n'';`, b => `a = "${without(b, /["\\]/g)}";`] },
  just: { code: ["a := 'b\"'", "# don't", 'c d="e": f'], kept: [b => `a := '''${b}'''`, b => `a := \`${without(b, /`/g)}\``], not: /'''/ },
  jsonc: { code: ['"a": [1, 2],', "// don't \"", '"b": "\\"",'], kept: [b => `"a": "${without(b, /["\\]/g)}",`] },
};

const BODY = [
  '', '', '  ', '\t', 'x  ', 'plain', "it's", 'say "hi"  ', '  # note', '// `tick`', '\\', 'a: b  ', '    four', '$(a) ${b}', '{c}', '/* d', '<e>  ', '- f',
  '"""', "'''", '```',
];

/** A file, and what it has to become. Each part is followed by spaces and blank lines that don't count. */
function build(language: string, r: (n: number) => number, options: Options): { text: string; expected: string } {
  const { code, kept, not } = KINDS[language], pick = <T>(list: T[]): T => list[r(list.length)];
  const most = language === 'markdown' ? Math.max(1, options.maxBlank!) : options.maxBlank!;
  // The first part isn't a comment, because blank lines after a comment at the top are kept.
  const first = code.find(c => !/^(\/\/|\/\*|#|--|<!--|<#)/.test(c))!;
  let text = '', expected = '';
  for (let i = 0, count = 2 + r(8); i < count; i++) {
    const body = Array.from({ length: 1 + r(6) }, () => pick(BODY)).filter(line => !not?.test(line)).join('\n');
    const part = i === 0 ? first : r(2) ? pick(code) : pick(kept)(body);
    const spaces = part.endsWith('\nTEXT') ? 0 : r(language === 'markdown' ? 2 : 3);
    // A blank line after a comment counts in some languages.
    const blanks = languageRules(language).commentGaps && /^(\/\*|\/\/|#)/.test(part) ? 0 : r(5);
    text += `${part}${' '.repeat(spaces)}\n${Array.from({ length: blanks }, () => `${pick(['', '', '  ', '\t'])}\n`).join('')}`;
    expected += `${part}\n${'\n'.repeat(i === count - 1 ? 0 : Math.min(blanks, most))}`;
  }
  return { text, expected };
}

const languageRules = (language: string): Language => {
  const rules = rulesFor(language, `file.${language}`);
  assert.ok(typeof rules === 'object');
  return rules;
};

for (const language of Object.keys(KINDS)) {
  test(`${language}: generated files are tidied exactly, and a second run changes nothing`, () => {
    const rules = languageRules(language);
    for (let seed = 1; seed <= 400; seed++) {
      for (const options of [TIDY, { ...TIDY, maxBlank: 0 }]) {
        const { text, expected } = build(language, random(seed), options), lines = splitLines(text), protection = protect(lines, rules);
        assert.equal(protection.unsure, undefined, `seed ${seed}\n${text}`);
        const after = applyEdits(lines, plan(lines, protection, options).edits);
        assert.equal(after.join('\n'), expected, `seed ${seed}\n${JSON.stringify(text)}`);
        assert.deepEqual(plan(after, protect(after, rules), options).edits, [], `seed ${seed}: a second run`);
        const words = (all: string[]): string[] => all.filter(l => !isBlank(l)).map(l => l.replace(/[ \t]+$/, ''));
        assert.deepEqual(words(after), words(lines));
      }
    }
  });

  test(`${language}: converting indentation leaves protected text alone, and a second run changes nothing`, () => {
    const rules = languageRules(language);
    for (let seed = 1; seed <= 400; seed++) {
      const lines = splitLines(build(language, random(seed), TIDY).text), protection = protect(lines, rules);
      for (const to of ['tabs', 'spaces'] as const) {
        const { edits } = planIndent(lines, protection, rules, to, 4), after = applyEdits(lines, edits);
        for (const { startLine } of edits) { assert.equal(protection.guards[startLine].indent, undefined); }
        assert.deepEqual(after.map(l => l.trimStart()), lines.map(l => l.trimStart()));
        assert.deepEqual(planIndent(after, protect(after, rules), rules, to, 4).edits, [], `seed ${seed}, to ${to}`);
      }
    }
  });
}

/** Everything TypeScript's own parser sees, apart from comments and the space between words. */
function parse(text: string, kind: ts.ScriptKind): string {
  const file = ts.createSourceFile('x', text, ts.ScriptTarget.Latest, true, kind), seen: unknown[] = [];
  assert.deepEqual((file as unknown as { parseDiagnostics: unknown[] }).parseDiagnostics, [], text);
  const visit = (node: ts.Node): void => {
    seen.push(node.kind);
    if (ts.isJsxText(node)) { seen.push(node.text.split('\n').map(l => l.trim()).filter(Boolean).join(' ')); return; }
    let children = 0;
    ts.forEachChild(node, child => { children++; visit(child); });
    if (ts.isTemplateLiteralToken(node) || ts.isStringLiteral(node)) { seen.push(node.text); } else if (!children && node.kind <= ts.SyntaxKind.LastToken) { seen.push(node.getText(file)); }
  };
  visit(file);
  return JSON.stringify(seen);
}

test("TypeScript's own parser reads generated files the same afterwards", () => {
  for (const [language, kind] of [['javascript', ts.ScriptKind.JSX], ['typescript', ts.ScriptKind.TS]] as const) {
    const rules = languageRules(language);
    for (let seed = 1; seed <= 300; seed++) {
      const lines = splitLines(build(language, random(seed), TIDY).text), protection = protect(lines, rules), before = parse(lines.join('\n'), kind);
      for (const edits of [
        plan(lines, protection, TIDY).edits, plan(lines, protection, REMOVE_ALL).edits,
        planIndent(lines, protection, rules, 'tabs', 2).edits, planIndent(lines, protection, rules, 'spaces', 4).edits,
      ]) { assert.equal(parse(applyEdits(lines, edits).join('\n'), kind), before, `seed ${seed}`); }
      assert.equal(parse(lines.join('\r\n'), kind), before, 'template literals read the same with CRLF');
    }
  }
});

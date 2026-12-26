import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { protect } from '../protect';
import { rulesFor } from '../languages';
import { planFor, REMOVE_ALL, run, TIDY, unsure } from './helpers';

/** `keep` holds spaces and blank lines that count. Around it there are some that don't. */
function protectsText(language: string, keep: string, before = '', after = ''): void {
  const dirty = `${before}${keep}  \n\n\n\n${after}`, tidy = `${before}${keep}\n`;
  assert.equal(run(dirty, language), after ? `${tidy}\n${after}` : tidy, `${language}: tidy`);
  assert.equal(run(dirty, language, { ...REMOVE_ALL, trimTrailing: true }), `${tidy}${after}`, `${language}: remove all`);
}

const unchanged = (language: string, text: string): void => {
  assert.deepEqual(planFor(text, language).edits, [], `${language}: tidy ${JSON.stringify(text)}`);
  assert.deepEqual(planFor(text, language, REMOVE_ALL).edits, [], `${language}: remove all ${JSON.stringify(text)}`);
};

test('multi-line strings keep their spaces and blank lines', () => {
  protectsText('javascript', 'const a = `x  \n\n\n  ${b ? `in  \n\n\n` : "`"}  \n\n\n`;', '', 'f();\n');
  protectsText('typescript', 'type A = `x  \n\n\n`;');
  protectsText('typescriptreact', '<a title="x  \n\n\ny">');
  protectsText('python', 'a = r"""x  \n\n\n\\"""  \n\n\n"""', '', 'b = 1\n');
  protectsText('python', "a = '''x \"\"\"  \n\n\n'''");
  protectsText('java', 'var a = """\n  x  \n\n\n  \\"""  \n""";');
  protectsText('swift', 'let a = """\n  \\(f("x"))  \n\n\n"""');
  protectsText('swift', 'let a = #"""\n  """  \n\n\n"""#');
  protectsText('go', 'var a = `x \\  \n\n\n`', '', 'var b = 1\n');
  protectsText('rust', 'let a = "x  \n\n\n\\"  \n\n\n";');
  protectsText('rust', 'let a = r#"x "  \n\n\n"#;');
  protectsText('csharp', 'var a = @"x ""  \n\n\n\\";');
  protectsText('csharp', 'var a = $@"x {b["k"]} {{  \n\n\n";');
  protectsText('csharp', 'var a = """"\n x """  \n\n\n """";');
  protectsText('cpp', 'auto a = R"x(a )"  \n\n\n)x";');
  protectsText('ruby', 'a = "x  \n\n\n #{b["\n\n\n"]}  \n"');
  protectsText('ruby', 'a = %w[x  \n\n\n [y]  \n]');
  protectsText('shellscript', 'a="x  \n\n\n $(echo "in  \n\n\n")  \n"');
  protectsText('shellscript', "a='x \\'\nb='  \n\n\n'");
  protectsText('powershell', '$a = "x `"  \n\n\n $(f "in  \n\n\n") "');
  protectsText('sql', "select 'it''s  \n\n\n';");
  protectsText('toml', 'a = """x  \n\n\n """""');
  protectsText('toml', "a = '''x \\  \n\n\n'''");
  protectsText('css', 'a::before { content: "x \\\n  b" }');
});

test('heredocs keep their spaces, blank lines and closing line', () => {
  protectsText('shellscript', "cat <<'EOF' | sort\nx  \n\n\n  EOF\nit's\nEOF\necho");
  protectsText('shellscript', 'cat <<-A - <<"B C"\nx  \n\n\n\tA\n\n\ny  \nB C\necho');
  protectsText('shellscript', 'x=$(cat <<EOF\n\n\n)  \nEOF\n)');
  protectsText('ruby', 'a = [<<~A, <<-"B b"]\n x  \n\n\n A\n\n\ny  \n B b\nc = 1');
  protectsText('powershell', '$a = @"\nx "  \n\n\n "@\n"@');
  protectsText('powershell', "$a = @'\nx '  \n\n\n'@");
  protectsText('dockerfile', 'RUN <<EOF\necho  \n\n\nEOF\nUSER a', '', 'CMD x\n');
  protectsText('sql', 'create function f() as $body$\nx  \n\n\n$$ \n$body$;');
  unchanged('ruby', 'puts DATA.read\n__END__\nx  \n\n\n\ny');
});

test('shell reads # and << only where they mean something', () => {
  protectsText('shellscript', 'echo ${#a} $# a#b "it\'s"', '# don\'t\n\n', 'x=${y#"a"}\n');
  protectsText('shellscript', 'n=$((1 << 2)); ((n <<= 1)); cat <<< "x"');
  assert.match(unsure('x="$(case $a in a) echo "b" ;; esac)"', 'shellscript')!, /case/);
});

test('a slash is told apart from a regular expression', () => {
  protectsText('javascript', 'const a = b / c, d = /[/`]/.test(e) ? `x  \n\n\n` : (f) / 2;');
  protectsText('javascript', 'if (a) /`/.test(b);', '', 'x();\n');
  protectsText('javascript', 'const a = `${(b + c) / 2}px  \n\n\n`; i++ / 2; x! / 2;');
  protectsText('ruby', 'a = b / 2; c =~ /"/; d.split(/`/)', '', 'x\n');
});

test('text between JSX tags may hold apostrophes and quotes', () => {
  protectsText('typescriptreact', "const a = <p>Don't {`x  \n\n\n`} the dogs' {b}</p>;");
  protectsText('javascriptreact', 'const a = <p>5" wide</p>;', '', 'f(`x`);\n');
});

test('YAML text blocks and text that runs on are kept', () => {
  protectsText('yaml', 'a: |\n  x  \n\n\n  y  \nc: 1', '', 'b: 1\n');
  protectsText('yaml', '- run: >-\n    x  \n\n\n    y  \n  c: 1', '', '- b\n');
  unchanged('yaml', 'a: |+\n  x\n\n\n');
  unchanged('yaml', 'a: one\n\n\n  two\n');
  unchanged('yaml', 'a: "one\n\n\n  two"\n');
  unchanged('yaml', "a: 'it''s\n\n\n  two'\n");
  unchanged('yaml', '[one\n\n\n two]\n');
  unchanged('yaml', '--- |\nx  \n\n\ny\n');
  assert.equal(run('a:\n\n\n  b: "x"\n\n\n  c: [1,\n\n\n 2]\n\n\n# d\n\n\ne: f\n', 'yaml', REMOVE_ALL), 'a:\n  b: "x"\n  c: [1,\n 2]\n# d\ne: f\n');
});

test('YAML text at the end of a file gets no line break, because that would become part of it', () => {
  unchanged('yaml', 'a: |\n  x');
  assert.equal(run('a: x', 'yaml'), 'a: x\n');
});

test('Markdown keeps line breaks, code and one blank line between paragraphs', () => {
  assert.equal(run('a  \nb \n\n\n\nc\n', 'markdown'), 'a  \nb\n\nc\n');
  assert.equal(run('a\n\n\n\nb\n', 'markdown', REMOVE_ALL), 'a\n\nb\n');
  for (const text of [
    '```js\nx  \n\n\ny\n```\n', '~~~~\n~~~\n\n\n```\n~~~~\n', '- a\n\n  ```\n  x  \n\n\n  ```\n', '> ```\n> x  \n>\n>\n> y\n> ```\n',
    'a\n\n    code  \n\n\n    code\n', '---\ntext: |\n  x  \n\n\n  y\n---\n', '<pre>\nx  \n\n\n</pre>\n', 'a <pre>x  \n\n\n</pre>\n',
  ]) { assert.deepEqual(planFor(text, 'markdown').edits, [], text); }
});

test('an indented ``` inside a code block does not close it', () => {
  const text = '```\n    ```\n\n\nx  \n```\n';
  assert.deepEqual(planFor(text, 'markdown').edits, []);
  assert.match(unsure('```\nx\n', 'markdown')!, /never closes/);
});

test('HTML and XML keep text where line breaks count', () => {
  protectsText('html', '<pre class="a">x  \n\n\n</pre>', '<p>a</p>\n', '<p>b</p>\n');
  protectsText('html', '<textarea>x  \n\n\n</textarea>');
  protectsText('html', '<a title="x  \n\n\ny">b</a>');
  protectsText('html', '<script>\nlet a = `x  \n\n\n`;\n</script>');
  protectsText('html', '<script type="text/template">\nx  \n\n\n</script>');
  assert.equal(run('<script type="module">\na();  \n\n\n\nb();\n</script>\n', 'html'), '<script type="module">\na();\n\nb();\n</script>\n');
  protectsText('xml', '<a>x  \n\n\ny</a>', '<r>\n', '</r>\n');
  protectsText('xml', '<a>\n\n\n</a>', '<r>\n', '</r>\n');
  protectsText('xml', '<![CDATA[x  \n\n\n]]>', '<r>\n', '</r>\n');
  assert.match(unsure('<style>p { white-space: pre-wrap }</style>', 'html')!, /styles/);
  assert.match(unsure('<p>{% if a %}</p>', 'html')!, /template/);
  assert.match(unsure('<a xml:space="preserve"> </a>', 'xml')!, /preserve/);
});

test('spaces at the end of a value are kept', () => {
  for (const language of ['bat', 'ini', 'properties', 'makefile']) {
    assert.equal(run('a=b  \n\n\n\nc=d\n', language), 'a=b  \n\nc=d\n', language);
  }
  unchanged('ini', '[a]\nb = c\n\n\n  more\n');
});

test('Make keeps define blocks and lines that hold only a tab', () => {
  unchanged('makefile', 'define newline\n\n\nendef\n');
  unchanged('makefile', 'a:\n\t\nb: a\n');
});

test('escaped spaces and lines that carry on are kept', () => {
  assert.equal(run('echo a \\  \n\n\nb\n', 'shellscript'), 'echo a \\  \n\nb\n');
  assert.equal(run('echo a \\\n\n\nb\n', 'shellscript', REMOVE_ALL), 'echo a \\\n\nb\n');
  assert.equal(run('#define A \\\n\nint b;\n', 'cpp', REMOVE_ALL), '#define A \\\n\nint b;\n');
  assert.equal(run('echo a ^\n\necho b\n', 'bat', REMOVE_ALL), 'echo a ^\n\necho b\n');
  assert.equal(run('Get-Item `\n\nb\n', 'powershell', REMOVE_ALL), 'Get-Item `\n\nb\n');
  assert.equal(run('a `  \nb\n', 'powershell'), 'a `  \nb\n');
});

test('comments at the top stay apart, and Go comments stay away from code', () => {
  assert.equal(run('// licence\n\n\n//go:build linux\n\n\npackage a\n\n\nvar b = 1\n', 'go', REMOVE_ALL), '// licence\n\n//go:build linux\n\npackage a\nvar b = 1\n');
  assert.equal(run('package a\n\n// #include <x.h>\n\nimport "C"\n', 'go', REMOVE_ALL), 'package a\n// #include <x.h>\n\nimport "C"\n');
  assert.equal(run('# a\n\n# escape=`\n\nFROM x\n', 'dockerfile', REMOVE_ALL), '# a\n\n# escape=`\n\nFROM x\n');
  assert.equal(run('\n\nx = 1\n\ny = 2\n', 'python', REMOVE_ALL), 'x = 1\ny = 2\n');
  unchanged('python', '#!/usr/bin/python\n\n# coding: latin-1\nx = 1\n');
});

test('a file that makes no sense is left alone completely', () => {
  for (const [language, text] of [
    ['python', 'a = 1  \n\n\n\nb = "x\n'], ['javascript', 'a();  \n\n\n\nlet b = `x\n'], ['shellscript', 'a  \n\n\n\ncat <<EOF\nx\n'], ['css', 'a {}  \n\n\n\n/* x\n'],
    ['sql', "select 1;  \n\n\n\nselect 'a\\'b';\n"], ['typescriptreact', 'a();  \n\n\n\n<p>Use ` here</p>\n'], ['html', '<p>a</p>  \n\n\n\n<pre>x\n'],
    ['yaml', 'a: 1  \n\n\n\nb: "x\n'], ['yaml', '{{- if .a }}\n\n\nb: 1  \n'], ['powershell', '\u201cx  \n\n\n\u201d\n'],
  ]) {
    assert.ok(unsure(text, language), `${language}: ${text}`);
    assert.deepEqual(planFor(text, language).edits, []);
  }
});

test('an unknown language only gets a line break at the end', () => {
  assert.equal(run('a  \n\n\n\nb', 'haskell'), 'a  \n\n\n\nb\n');
  assert.equal(run('a  \n\n\n', 'haskell', TIDY), 'a  \n\n\n');
  assert.equal(run('a\t\t\n\n\n', 'plaintext', TIDY, undefined, '/x/data.tsv'), 'a\t\t\n\n\n');
  assert.equal(run('a  \n\n\n\nb', 'plaintext', TIDY, undefined, '/x/notes.txt'), 'a\n\nb\n');
  assert.equal(run('a  ', 'plaintext', TIDY, undefined, '/x/LICENSE'), 'a\n');
  assert.equal(rulesFor('constructor', 'x'), 'end');
});

test('patches and templates are never changed', () => {
  for (const [language, name] of [['diff', 'x'], ['plaintext', '/a/b.patch'], ['plaintext', '/a/b.diff'], ['handlebars', 'x'], ['jinja-html', 'x'], ['php', 'x.php'], ['razor', 'x.cshtml']]) {
    assert.equal(rulesFor(language, name), 'never', name);
  }
});

test('files with very long lines are left alone, unless nothing in them needs protecting', () => {
  const file = (length: number): string[] => [`a = "${'b'.repeat(length - 6)}"`, 'c  '];
  const typescript = rulesFor('typescript', 'a.ts'), json = rulesFor('json', 'a.json');
  assert.ok(typescript !== 'never' && json !== 'never');
  assert.equal(file(20_000)[0].length, 20_000);
  assert.equal(protect(file(20_000), typescript).unsure, undefined);
  assert.match(protect(file(20_001), typescript).unsure!, /longer than 20,000/);
  assert.equal(protect(file(20_001), json).unsure, undefined);
});

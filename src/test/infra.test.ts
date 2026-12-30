import { strict as assert } from 'node:assert';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { rulesFor } from '../languages';
import { protect } from '../protect';
import { isBlank, splitLines } from '../text';
import { planFor, REMOVE_ALL, run, TIDY, unsure } from './helpers';

const NONE = { ...REMOVE_ALL, trimTrailing: true };

/** `keep` holds spaces and blank lines that count. The ones after it don't. `name` is for types that go by file name. */
function protectsText(language: string, keep: string, name = 'file'): void {
  for (const options of [TIDY, NONE]) { assert.equal(run(`${keep}  \n\n\n\n`, language, options, undefined, name), `${keep}\n`, `${language} ${name}`); }
}

function refuses(language: string, text: string, why: RegExp, name = 'file'): void {
  const rules = rulesFor(language, name);
  assert.ok(rules !== 'never');
  assert.match(protect(splitLines(text), rules).unsure ?? 'nothing', why, text);
  assert.deepEqual(planFor(text, language, TIDY, undefined, name).edits, []);
}

test('Terraform and other HCL keep heredocs', () => {
  protectsText('terraform', 'a = <<EOT\nx  \n\n\n"y  \n  EOT');
  protectsText('hcl', 'a = [<<-E-1\n\n\nit\'s  \n E-1\n, "${b["c"]} %{ if d }"]');
  protectsText('terraform', 'a = "$${" # don\'t "\nb = "%%{" // "\n/* " */ c = "\\""');
  refuses('terraform', 'a = <<EOT  \nx\nEOT\n', /a heredoc/);
  refuses('terraform', 'a = <<EOT\nx  \n\n\n', /never closes/);
});

test('Bicep keeps multi-line strings', () => {
  protectsText('bicep', "var a = '''x  \n\n\n it's \\''''");
  protectsText('bicep', "var a = $$'''${x  \n\n\n $${b['c']} $$${d}'''");
  protectsText('bicep', "var a = 'it\\'s ${b ? 'c' : '${d}'}' // don't");
  refuses('bicep', "var a = 'x  \n\n\n", /quote/);
});

test('Groovy keeps multi-line strings, and says no to slashes that can be read in two ways', () => {
  protectsText('groovy', 'sh """\nx  \n\n\n${b["c"]} \\"""  \n"""');
  protectsText('groovy', "#!/usr/bin/env groovy it's\nsh '''\nx \"\"\"  \n\n\n'''");
  protectsText('groovy', 'a = b / 2 // it\'s\nc = d =~ /["\'\\/]\\d/\ne = f ? /"/ : g / 3');
  refuses('groovy', 'a = $/x  \n\n\n/$\n', /starts with \$\//);
  refuses('groovy', 'a = /x  \n\n\n/\n', /slash/);
  refuses('groovy', 'println /"x/\n', /slash/);
});

test('Puppet keeps strings and heredocs', () => {
  protectsText('puppet', "$a = 'x  \n\n\n\\''");
  protectsText('puppet', '$a = "x  \n\n\n${b["c"]}"');
  protectsText('puppet', 'f(@(A), @("B C":json/L))\nx  \n\n\nit\'s\n  | A\n\n\n"  \n |- B C');
  protectsText('puppet', "if $a =~ /[\"\\/]/ and $b / 2 { } # don't");
  refuses('puppet', '$a = @(END)\nx  \n\n\nTHE END\nEND\n', /middle of a line/);
});

test('nginx and Caddy only read a quote where a word starts', () => {
  const nginx = 'nginx.conf';
  protectsText('properties', 'log_format a \'x  \n\n\n"\' # don\'t\n  "y";', nginx);
  protectsText('nginx', 'location ~ a"b { return 200 "\\"x  \n\n\n"; }', 'etc/nginx/sites-enabled/shop');
  protectsText('properties', 'if ($a ~ ^b\\"c) { set $d ${e}"; }', nginx);
  refuses('properties', 'content_by_lua_block {\n  x = "\n}\n', /Lua/, nginx);
  protectsText('caddyfile', 'respond `x  \n\n\n"` # don\'t');
  protectsText('caddyfile', 'respond it"s "x \\"  \n\n\n"');
  protectsText('caddyfile', 'respond <<HTML\nx  \n\n\n"  \n  HTML 200');
  refuses('caddyfile', 'respond <<HTML  \nx\nHTML\n', /space after/);
  refuses('caddyfile', 'respond <<HTML\nx  \n\n\nyHTML\nHTML\n', /middle of a line/);
});

test('Rego, Jsonnet, CUE and Nix keep their raw and multi-line strings', () => {
  protectsText('rego', 'a := `x " \\  \n\n\n`');
  protectsText('rego', 'a := $"it\'s {b["c"]} \\{"\nd := $`x  \n\n\n{e["`"]}`');
  assert.equal(run('# METADATA\n# title: x\n\n\n\nallow := 1\n\nb := 2\n', 'rego', REMOVE_ALL), '# METADATA\n# title: x\n\nallow := 1\nb := 2\n');
  protectsText('jsonnet', "{ a: 'x  \n\n\n\\'', b: @\"y\"\"  \n\n\n\\\" } // it's");
  protectsText('jsonnet', '{\n  a: |||\n    x  \n\n\n      |||\n  ||| % "b",\n}');
  refuses('jsonnet', 'a: |||\n  x  \n\n\n y\n  |||\n', /text block/);
  protectsText('cue', 'a: """\n\tx  \n\n\n\t\\(b["c"]) " """\n\t"""');
  protectsText('cue', "a: #\"\"\"\n\"\"\"  \n\n\n\"\"\"#\nb: #\"it's \\#(\"c\") \\d\"# // don't");
  refuses('cue', 'a: string @go(x,\n\n\n  y)\n', /attribute/);
  protectsText('nix', "a' = ''\n  x  \n\n\n  ''${b} ''' ${c \"''\"} $${ ''\\n\n'';");
  protectsText('nix', 'a = "x  \n\n\n $${ ${b "c"}"; # don\'t');
});

test('a Justfile keeps its recipes, and the comments above them', () => {
  protectsText('just', 'a := "x  \n\n\n\\""\nb := `c  \n\n\n`');
  assert.equal(run('a: b  \n    echo "it\'s  \n\n\n    done  \n\n\n\nb:\n', 'just'), 'a: b\n    echo "it\'s  \n\n\n    done  \n\nb:\n');
  assert.equal(run('a := "b"\n\n# Not about c\n\nc:\n  d\n\n\ne:\n', 'just', REMOVE_ALL), 'a := "b"\n# Not about c\n\nc:\n  d\ne:\n');
  refuses('just', "a := f'{{ b }}'\n", /expression/);
});

test('JSON strings that run over lines are kept, as Azure templates allow', () => {
  protectsText('json', '{ "a": "x \\"  \n\n\n// y", // it"s\n /* " */ "b": 1 }');
  refuses('json', '{ "a": "x  \n\n\n', /never closes/);
});

test('.env values and systemd units are kept', () => {
  assert.equal(run('A=b  \n\n\n\nC="x  \n\n\n # y"\nD=it\'s\n', 'dotenv'), 'A=b  \n\nC="x  \n\n\n # y"\nD=it\'s\n');
  assert.equal(run("A='x  \n\n\n'\n", 'plaintext', TIDY, undefined, 'app/.env.local'), "A='x  \n\n\n'\n");
  refuses('dotenv', "A='x \\'\nB=1  \n\n\n'\n", /backslash/);
  const unit = '[Service]\nExecStart=a \\\n# note\n\nb=c  \n';
  assert.deepEqual(planFor(unit, 'plaintext', REMOVE_ALL, undefined, 'x.service').edits, []);
  assert.equal(run('[Unit]\n\n\n\nA=b  \n', 'plaintext', TIDY, undefined, 'x.timer'), '[Unit]\n\nA=b  \n');
});

test('Apache files are tidied, unless they hold Perl', () => {
  protectsText('properties', 'Alias "/a" \\\n  "/b"', 'httpd.conf');
  refuses('properties', '<Perl>\n$a = "x  \n\n\n";\n</Perl>\n', /Perl/, 'httpd.conf');
});

test('files are recognised by name when no extension knows the language', () => {
  const same = (name: string, language: string, id = 'plaintext'): void => assert.equal(rulesFor(id, name), rulesFor(language, 'x.txt'), name);
  for (const name of ['main.tf', 'a.tfvars', 'a.tofu', 'a.pkr.hcl', '.terraform.lock.hcl']) { same(name, 'terraform'); }
  for (const [name, language] of [['a.bicep', 'bicep'], ['a.bicepparam', 'bicep'], ['a.pp', 'puppet'], ['Caddyfile', 'caddyfile'], ['Caddyfile.dev', 'caddyfile'], ['a.rego', 'rego'], ['a.libsonnet', 'jsonnet'],
    ['a.cue', 'cue'], ['a.nix', 'nix'], ['justfile', 'just'], ['.justfile', 'just'], ['a.just', 'just'], ['.env', 'dotenv'], ['.env.local', 'dotenv'], ['app.env', 'dotenv'], ['a.service', 'systemd-unit-file']]) { same(name, language); }
  same('/etc/systemd/system/x.service.d/override.conf', 'systemd-unit-file', 'properties');
  // VS Code guesses a language for files without an extension.
  for (const [name, language] of [['Justfile', 'just'], ['Caddyfile', 'caddyfile'], ['.ssh/config', 'plaintext'], ['ssh_config', 'plaintext']]) { for (const guess of ['ruby', 'shellscript', 'ini', 'python']) { same(name, language, guess); } }
  for (const [name, language] of [['.env.js', 'javascript'], ['Caddyfile.md', 'markdown'], ['nginx/setup.conf', 'python']]) { same(name, language, language); }
  same('docker-bake.hcl', 'hcl', 'dockerbake');
  same('haproxy.cfg', 'haproxy', 'haproxy');
  for (const id of ['jenkinsfile', 'groovy', 'plaintext', 'unknown', 'java']) { same('ci/Jenkinsfile', 'groovy', id); }
  // An nginx extension calls every .conf file nginx.
  assert.equal(rulesFor('nginx', 'nginx.conf'), rulesFor('properties', '/srv/nginx/conf.d/a.conf'));
  assert.equal(run('a = b  \n', 'nginx', TIDY, undefined, 'other.conf'), 'a = b  \n');
  assert.equal(rulesFor('plaintext', 'a.rules'), 'end');
});

test('template files are never changed, whatever language VS Code gives them', () => {
  for (const [id, name] of [['ruby', 'a.html.erb'], ['puppet', 'a.epp'], ['yaml', 'a.yaml.j2'], ['terraform', 'a.tftpl'], ['plaintext', 'chart/templates/NOTES.txt'], ['yaml', 'chart/templates/_helpers.tpl'], ['helm', 'chart/templates/a.yaml']]) {
    assert.equal(rulesFor(id, name), 'never', name);
  }
  for (const text of ['a: {{ .Values.b }}\n', '- {{ b }}\n', '{% if a %}\nb: 1\n']) { assert.match(unsure(text, 'yaml')!, /template/, text); }
  // In a chart, any {{ makes the file a template. Elsewhere, such as in Ansible, it can be part of a value.
  const named = 'a: b-{{ .Release.Name }}  \n\n\n\nc: 1\n';
  assert.equal(run(named, 'yaml', TIDY, undefined, 'chart/templates/a.yaml'), named);
  assert.equal(run(named, 'yaml', TIDY, undefined, 'play.yml'), 'a: b-{{ .Release.Name }}\n\nc: 1\n');
  assert.equal(run('a: ${{ b }}  \n', 'yaml', TIDY, undefined, 'templates/build.yml'), 'a: ${{ b }}\n');
  for (const text of ['a: "{{ b }}"\n', 'a: ${{ b }}\n', 'a: $[[ inputs.b ]]\n', 'a: {b: {c: d}}\n', 'a: |\n  {{ b }}\n']) { assert.equal(unsure(text, 'yaml'), undefined, text); }
});

test('every example is tidied, and only spaces that do not count go', () => {
  const root = join(__dirname, '..', '..', 'examples', 'infra');
  const id = (name: string): string => (name === 'Vagrantfile' ? 'ruby' : name === 'Jenkinsfile' ? 'groovy' : /\.ya?ml$/.test(name) ? 'yaml' : /\.json$/.test(name) ? 'json' : /\.(conf|cfg)$/.test(name) ? 'properties' : 'plaintext');
  for (const name of readdirSync(root, { withFileTypes: true }).filter(e => e.isFile()).map(e => e.name)) {
    const text = readFileSync(join(root, name), 'utf8'), result = planFor(text, id(name), TIDY, undefined, name);
    assert.ok(result.removed, `${name} is recognised`);
    const after = run(text, id(name), TIDY, undefined, name), words = (all: string): string[] => splitLines(all).filter(l => !isBlank(l)).map(l => l.trimEnd());
    assert.deepEqual(words(after), words(text), name);
    assert.deepEqual(planFor(after, id(name), TIDY, undefined, name).edits, [], `${name}: a second run`);
  }
});

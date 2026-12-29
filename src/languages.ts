// Which rules apply to a file, from the language VS Code gives it and its name.

import { Protection, Unsure } from './guard';
import { INFRA, scanJust } from './infra';
import { scanApache, scanDockerfile, scanEnv, scanFree, scanJson, scanMakefile, scanUnit, scanValues } from './linerules';
import { scanMarkdown } from './markdown';
import { scanMarkup } from './markup';
import { scanCode, Syntax } from './scanner';
import { SYNTAXES } from './syntaxes';
import { scanYaml } from './yaml';

export interface Language {
  scan: (lines: string[]) => Protection;
  /** Characters that carry a line on to the next one, or make a space after them count. */
  continuation: string;
  /** Comments at the top of the file can mean something, such as a licence or a setting for a tool. */
  headComments?: boolean;
  /** A comment straight above some code belongs to it, so a blank line between them counts. */
  commentGaps?: boolean;
  /** Text that holds line breaks reads the same with any line ending. */
  anyLineEnding?: boolean;
  /** The language only works with this line ending. */
  onlyLineEnding?: '\n' | '\r\n';
  /** Very long lines are quick to check and common in this format. */
  anyLength?: boolean;
  /** Why indentation can't be converted, or 'multiples' when only exact multiples of the tab size can become tabs. */
  indentation?: 'multiples' | string;
}

/** 'end' files only ever get a missing line break at the end. 'never' files aren't touched. */
export type Rules = Language | 'end' | 'never';

const code = (syntax: Syntax, more: Partial<Language> = {}): Language => ({ scan: lines => scanCode(lines, syntax), continuation: '\\', headComments: true, ...more });
const free: Language = { scan: scanFree, continuation: '\\', anyLength: true }, json: Language = { ...free, scan: scanJson };
const values = (continuation: string, onlyLineEnding?: '\r\n'): Language => ({ scan: scanValues, continuation, onlyLineEnding });
const js = code(SYNTAXES.js, { anyLineEnding: true }), ts = code(SYNTAXES.ts, { anyLineEnding: true });
const cFamily = code(SYNTAXES.c), css = code(SYNTAXES.css), scss = code(SYNTAXES.scss);
const yaml: Language = { scan: scanYaml, continuation: '\\', headComments: true, indentation: 'YAML indentation has meaning' };
/** A Helm chart keeps templates that look like YAML in this folder. */
const chartYaml: Language = {
  ...yaml, scan: lines => {
    const row = lines.findIndex(line => /(^|[^$])\{\{/.test(line));
    if (row >= 0) { throw new Unsure('a template', row); }
    return scanYaml(lines);
  },
};

const hcl = code(INFRA.hcl), bicep = code(INFRA.bicep), groovy = code(INFRA.groovy), puppet = code(INFRA.puppet), nginx = code(INFRA.nginx), caddy = code(INFRA.caddy), haproxy = code(INFRA.haproxy);
const rego = code(INFRA.rego, { commentGaps: true }), jsonnet = code(INFRA.jsonnet), cue = code(INFRA.cue, { commentGaps: true }), nix = code(INFRA.nix);
const just: Language = { scan: scanJust, continuation: '\\', headComments: true, commentGaps: true, indentation: 'recipes need their indentation' };
const apache: Language = { scan: scanApache, continuation: '\\' }, unit: Language = { scan: scanUnit, continuation: '\\' }, env: Language = { scan: scanEnv, continuation: '\\' };

const LANGUAGES: Record<string, Rules> = {
  plaintext: free, ignore: free, json, jsonc: json, jsonl: json,
  javascript: js, javascriptreact: js, typescript: ts, typescriptreact: js,
  css, scss, less: scss,
  c: cFamily, cpp: cFamily, 'objective-c': cFamily, 'objective-cpp': cFamily,
  csharp: code(SYNTAXES.csharp),
  java: code(SYNTAXES.java, { anyLineEnding: true }),
  swift: code(SYNTAXES.swift),
  go: code(SYNTAXES.go, { anyLineEnding: true, commentGaps: true }),
  rust: code(SYNTAXES.rust),
  python: code(SYNTAXES.python, { anyLineEnding: true, indentation: 'multiples' }),
  ruby: code(SYNTAXES.ruby),
  shellscript: code(SYNTAXES.shell, { onlyLineEnding: '\n' }),
  powershell: code(SYNTAXES.powershell, { continuation: '`\\' }),
  sql: code(SYNTAXES.sql),
  toml: code(SYNTAXES.toml),
  html: { scan: lines => scanMarkup(lines, false), continuation: '' },
  xml: { scan: lines => scanMarkup(lines, true), continuation: '' }, xsl: { scan: lines => scanMarkup(lines, true), continuation: '' },
  yaml, dockercompose: yaml, 'github-actions-workflow': yaml, 'azure-pipelines': yaml, ansible: yaml,
  markdown: { scan: scanMarkdown, continuation: '\\', indentation: 'Markdown indentation has meaning' },
  makefile: { scan: scanMakefile, continuation: '\\', onlyLineEnding: '\n', indentation: 'Make needs its tabs' },
  dockerfile: { scan: scanDockerfile, continuation: '\\`', headComments: true, onlyLineEnding: '\n' },
  ini: values('\\'), properties: values('\\'), bat: values('^\\', '\r\n'),
  hcl, dockerbake: hcl, terraform: hcl, 'terraform-vars': hcl, 'terraform-stack': hcl, 'terraform-deploy': hcl, 'terraform-test': hcl, 'terraform-mock': hcl,
  'terraform-search': hcl, 'terraform-policy': hcl, 'terraform-policytest': hcl, opentofu: hcl, 'opentofu-vars': hcl, 'opentofu-test': hcl, 'opentofu-mock': hcl,
  bicep, 'bicep-params': bicep, groovy, jenkinsfile: groovy, puppet, haproxy, caddyfile: caddy, rego, jsonnet, cue, nix, just, dotenv: env,
  packer: hcl, packervars: hcl, 'systemd-unit-file': unit,
  // Extensions for these claim every .conf file, so only the file name tells what it is.
  nginx: values('\\'), NGINX: values('\\'), apacheconf: values('\\'),
};

/** Templates copy their line breaks to the output, so even the end of the file counts. */
const TEMPLATE = /handlebars|mustache|jinja|django|erb|ejs|razor|twig|liquid|blade|php|velocity|smarty|helm|gotmpl/i;
/** These come before the language ID, because VS Code gives .erb to Ruby and .epp to Puppet. */
const TEMPLATE_FILE = /\.(tpl|tmpl|gotmpl|tftpl|ctmpl|j2|jinja2?|erb|epp)$|\/templates\/([^/]+\/)*NOTES\.txt$/i;
const PATCH = /\.(diff|patch|rej)$/i;
const BY_EXTENSION: Record<string, Language> = {
  toml: LANGUAGES.toml as Language, txt: free, text: free, yml: yaml,
  tf: hcl, tfvars: hcl, tofu: hcl, hcl, bicep, bicepparam: bicep, pp: puppet, caddyfile: caddy, rego, jsonnet, libsonnet: jsonnet, cue, nix, just, justfile: just, env,
  service: unit, socket: unit, timer: unit, mount: unit, automount: unit,
};
/** VS Code calls these plain text or settings files, unless an extension knows better. */
const BY_NAME: [RegExp, Language][] = [
  [/\/nginx\.conf$|\.nginx$|\/nginx\/([^/]+\/)*([^/]+\.conf|sites-(available|enabled)\/[^/]+)$/i, nginx],
  [/\/(httpd|apache2)\.conf$|\/\.htaccess$|\/(httpd|apache2)\/([^/]+\/)*([^/]+\.conf|sites-(available|enabled)\/[^/]+)$/i, apache],
  [/\/haproxy\.cfg$/i, haproxy], [/\/caddyfile(\.[^/]*)?$/i, caddy], [/\/\.?justfile$/i, just], [/\/jenkinsfile$/i, groovy], [/\/\.env(\.[^/]*)?$/i, env],
  [/\/sshd?_config$|\/\.ssh\/config$/i, free],
  [/\/systemd\/([^/]+\/)*[^/]+\.(target|path|slice|swap|scope|device|link|network|netdev|nspawn|conf)$/i, unit],
];

/** Files with no extension that are known to hold ordinary writing. Untitled ones are the user's own notes. */
const PROSE_NAME = /^(readme|licen[cs]e|copying|notice|authors|contributors|maintainers|changelog|changes|news|todo|install|untitled-\d+)$/i;
/** These end in .txt but are build files. */
const CODE_TXT = /(^|\/)(cmakelists|cmakecache|meson_options)\.txt$/i;

const UNKNOWN = new Set(['plaintext', 'ini', 'properties', 'nginx', 'NGINX', 'apacheconf']);

export const isPatch = (languageId: string, fileName: string): boolean => languageId === 'diff' || PATCH.test(fileName);

export function rulesFor(languageId: string, fileName: string): Rules {
  const rules = findRules(languageId, fileName);
  return rules === yaml && /\/templates\//i.test(`/${fileName}`) ? chartYaml : rules;
}

function findRules(languageId: string, fileName: string): Rules {
  if (isPatch(languageId, fileName) || (TEMPLATE.test(languageId) && !Object.hasOwn(LANGUAGES, languageId)) || TEMPLATE_FILE.test(fileName)) { return 'never'; }
  // VS Code guesses the language of a file without an extension, so there a name it doesn't know is worth more.
  const guessed = !/[^/]\.[^./]+$/.test(fileName);
  const named = guessed || UNKNOWN.has(languageId) ? BY_NAME.find(([pattern]) => pattern.test(`/${fileName}`)) : undefined;
  if (named) { return named[1]; }
  if (languageId !== 'plaintext') { return Object.hasOwn(LANGUAGES, languageId) ? LANGUAGES[languageId] : 'end'; }
  // VS Code calls every file it doesn't know plain text, so an unknown extension isn't proof that it is.
  const extension = /[^/]\.([^./]+)$/.exec(fileName)?.[1].toLowerCase();
  if (extension === undefined) { return PROSE_NAME.test(fileName.slice(fileName.lastIndexOf('/') + 1)) ? free : 'end'; }
  if (CODE_TXT.test(fileName)) { return 'end'; }
  return Object.hasOwn(BY_EXTENSION, extension) ? BY_EXTENSION[extension] : 'end';
}

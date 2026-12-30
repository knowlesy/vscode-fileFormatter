# Simple File Formatter

Remove blank lines, trim spaces and format code, without changing what a file means.

![A TypeScript file after tidying. The message says which lines were left alone](images/screenshots/tidy.png)

- **One command tidies a file.** It runs the formatter you already have, then tidies spaces at the end of lines, long runs of blank lines, the end of the file and mixed line endings.
- **It knows where spaces count.** Multi-line strings, heredocs, YAML text blocks, Markdown code and `<pre>` stay exactly as they are. When it isn't sure, it changes nothing and says why.
- **Made for infrastructure files too:** Terraform, Bicep, Kubernetes, Docker, Jenkins, nginx and [many more](#what-is-protected).
- **Whole folders,** or only your uncommitted files, with a preview first.

## Use it

Click **Tidy** in the status bar and the open file is tidied. For everything else, run **Simple File Formatter: Show Menu** in the Command Palette, where each command is also listed.

| Command | What it does |
| --- | --- |
| **Tidy File** | Does everything: runs the formatter you already have for that language, trims spaces, squeezes blank lines, ends the file with one line break and makes line endings match. Without a formatter it does the rest. |
| **Format Code** | Only runs the formatter you already have for that language |
| **Squeeze Blank Lines** | Shortens runs of blank lines to one, or to the number you set. Only in the Command Palette. |
| **Remove All Blank Lines** | Removes them all, apart from the ones that count |
| **Remove All Blank Lines, Even Inside Strings** | Removes them all, with no protection. This can change what the file means. |
| **Convert Tabs to Spaces**, **Convert Spaces to Tabs** | Changes the indentation, using the editor's tab size |
| **Show Hidden Characters** | Highlights zero-width spaces, non-breaking spaces and similar in this file. See [Hidden characters](#hidden-characters). |
| **Show Hidden Characters Settings** | Lists them so you can remove the ones you tick, and lets you show them in all files |
| **Hide Hidden Characters** | Takes the highlights away again |
| **Tidy Folder** | Tidies every file in a folder, without running a formatter. Also in the Explorer's right-click menu for folders. |
| **Tidy Uncommitted Files** | Tidies the files Git lists as changed or new, without running a formatter |

Select some lines first to work on those only. **Tidy File** then uses the formatter for selected lines, if there is one. **Format Code** and the two **Show Hidden Characters** commands always use the whole file.

To have a click on **Tidy** open this menu instead, set `simpleFileFormatter.statusBarClick` to `menu`.

### Hidden characters

Run **Show Hidden Characters**. They light up in the file and stay lit while you click elsewhere, type or change tab. The status bar says if the file has none.

To remove some, run **Show Hidden Characters Settings**, tick them in the list and click **OK**. After ticking with the mouse, Enter only changes the tick. Press Escape to close the list. They are lit while the list is open. Unless you click the eye at the top of it, closing it leaves them as they were before: on or off.

![A zero-width space and two non-breaking spaces, highlighted](images/screenshots/hidden.png)

| State | How to get it |
| --- | --- |
| Off, as it starts | **Hide Hidden Characters**, or one click on the status bar button while they are shown |
| On, in this file | **Show Hidden Characters**, or one click on the eye at the top of the settings list. It lasts through **Reload Window**, until you close VS Code. |
| On, in all files | Two quick clicks on the eye at the top of the settings list. It is kept in your settings until you turn it off. |

For a button in the status bar, tick `simpleFileFormatter.showHiddenCharactersButton`. It says which state you are in. Click it once for this file, twice quickly for all files, and once more to turn them off.

While they are on in all files, one click on the eye keeps only this file, and one click on the button turns them off everywhere.

VS Code writes some direction marks out itself, such as `[U+202E]`. Those only get the colour around the label. In code files VS Code also draws its own box around some characters, so a zero-width one can look marked twice. Only the first 10,000 characters in a file are lit, and none in a file over 5 MB.

### Tidy automatically

Tick any of these in the settings. All are off until you do.

- **Tidy On Save:** when you save a file. Auto save after a delay doesn't count, so it never removes a space you just typed.
- **Tidy On Click Out:** when you go from a file to another one.
- **Tidy On Leave Window:** when you leave the VS Code window.

The last two only tidy files with unsaved changes, and don't save them for you. They leave the line with your cursor alone. None of the three runs a formatter.

![The settings, with a tick box for each moment](images/screenshots/settings.png)

### Many files at once

**Tidy Folder** and **Tidy Uncommitted Files** never run a formatter. They only tidy spaces, blank lines, line endings and the end of each file. They first count what would change. Then you choose: **Preview** shows every change, and you can untick any before you press **Apply**. **Tidy Now** goes ahead without the preview. Files are saved afterwards, except those that already had unsaved edits. Saving them doesn't set off format on save or other extensions' save steps. After a preview, VS Code shows each changed file for a moment to save it.

![The preview for a folder, with each file and its changes](images/screenshots/preview.png)

They skip what `.gitignore` and `files.exclude` hide, links, `.git` and `node_modules`.

## What is protected

| Files | What stays as it is |
| --- | --- |
| JavaScript, TypeScript, Python, Go, Rust, C, C++, Objective-C, C#, Java, Swift, Ruby, PowerShell, SQL, TOML, CSS, SCSS, Less | Strings that run over several lines, with their indentation |
| Bicep, Groovy (Jenkinsfiles, Gradle), Puppet, nginx, Caddy, Rego, Jsonnet, CUE, Nix | The same, including raw strings and text blocks |
| Shell scripts, Ruby (Vagrantfiles), PowerShell, Dockerfiles, Terraform, OpenTofu, Packer and other HCL, Puppet, Caddy | Heredocs and here-strings |
| YAML: Kubernetes, Kustomize, Docker Compose, CloudFormation, Helm values, GitHub Actions, GitLab CI, Azure Pipelines, Ansible, Prometheus rules | Text blocks (`\|` and `>`) and text that runs over several lines |
| Markdown | Code, front matter, HTML blocks, two spaces that make a line break, and one blank line between paragraphs |
| HTML, XML | `<pre>`, `<textarea>`, attribute values, strings in scripts, and any XML text |
| Makefiles, Justfiles | Spaces at the end of a line, tabs and `define` blocks in Makefiles, and whole recipes in Justfiles |
| `.env`, `.ini`, `.properties`, other `.conf` files, systemd units, batch files | Spaces at the end of a line, and `.env` values that run over several lines |
| JSON, such as Azure and CloudFormation templates | Strings that run over several lines, which Azure allows |
| Apache, HAProxy and ssh settings, plain text (`.txt` files, untitled files and names such as `README` or `LICENSE`) | Nothing needs protecting |
| Any other language, CSV, TSV, other files with no extension, `CMakeLists.txt` | Everything. Only a missing line break at the end is added. |
| Patches, PHP and templates such as Helm, Jinja, ERB, EPP or Handlebars, YAML with `{{ }}` in a `templates` folder, and YAML where a line or a value starts with `{{` or `{%` | The whole file |

One blank line also stays after a comment at the top of a file, after a line that ends in a backslash, and after a comment in Go, Rego, CUE and Justfiles, because each of these can count.

Files such as `main.tf`, `Caddyfile` or `nginx.conf` are recognised by name, so you don't need an extension for their language.

## Settings

| Setting | Default | Effect |
| --- | --- | --- |
| `simpleFileFormatter.trimTrailingSpaces` | `true` | Tidying removes spaces and tabs at the end of lines |
| `simpleFileFormatter.squeezeBlankLines` | `true` | Tidying shortens long runs of blank lines |
| `simpleFileFormatter.maxBlankLines` | `1` | How many blank lines in a row to keep. Python keeps 2. |
| `simpleFileFormatter.finalNewline` | `true` | Tidying ends the file with exactly one line break |
| `simpleFileFormatter.lineEndings` | `match` | `match` makes mixed line endings the same, `lf` and `crlf` change them, `keep` leaves them |
| `simpleFileFormatter.tidyOnSave` | `false` | Tidies a file when you save it |
| `simpleFileFormatter.tidyOnClickOut` | `false` | Tidies a file when you go to another one |
| `simpleFileFormatter.tidyOnLeaveWindow` | `false` | Tidies the open file when you leave the VS Code window |
| `simpleFileFormatter.excludeLanguages` | `[]` | Languages to skip in folders and when tidying automatically, such as `markdown` |
| `simpleFileFormatter.excludePaths` | `[]` | Files and folders to skip in folders and when tidying automatically, such as `dist` or `**/*.min.js` |
| `simpleFileFormatter.showStatusBarItem` | `true` | Shows **Tidy** in the status bar |
| `simpleFileFormatter.statusBarClick` | `tidy` | What clicking **Tidy** does: `tidy` tidies the file straight away, `menu` opens the menu |
| `simpleFileFormatter.showHiddenCharactersButton` | `false` | Shows a button for hidden characters in the status bar |
| `simpleFileFormatter.showHiddenCharactersEverywhere` | `false` | Shows hidden characters in all files |

The settings for tidying, and for tidying automatically, can also be set for one language, for example `"[markdown]": { "simpleFileFormatter.tidyOnSave": false }`.

A setting with a value of the wrong kind, such as `"false"` for a tick box, counts as its default.

An `.editorconfig` file wins over these settings for `trim_trailing_whitespace`, `insert_final_newline`, `end_of_line`, `indent_size` and `tab_width`. Protected text stays protected.

## Good to know

- Files over 5 MB, read-only files and anything in `.git` or `node_modules` are left alone. So are files with a line over 20,000 characters, unless they are JSON or plain text.
- A folder run checks up to 1,000 files and looks through up to 50,000 files and folders to find them. It says so if there are more. It only reads UTF-8 files. Open a file with another encoding to tidy it by itself.
- It reads `.gitignore` files inside the workspace folder, not your global one.
- One undo reverts a command. **Tidy File** can take two: one for tidying and one for the formatter.
- After **Tidy Now**, each file has its own undo. After a preview, VS Code treats all the files as one change, so undoing it in one file undoes it in all of them.
- What a formatter does to your code is up to that formatter. VS Code doesn't say if one failed, so the status bar only says that it changed nothing.
- If **Tidy File** can't tell which spaces count in a file, it doesn't run the formatter either. **Format Code** still does.
- **Tidy On Click Out** doesn't notice a click in the Explorer or a panel, because VS Code doesn't tell extensions. It does if you set VS Code's own auto save to `onFocusChange`.
- When you open a file with mixed line endings, VS Code makes them match, and writes that the next time the file is saved.
- In a folder you haven't trusted (Restricted Mode), VS Code turns Git off, so **Tidy Uncommitted Files** can't list any files. The rest works, but that folder's settings can't turn on automatic tidying.
- The rules for Bicep, Groovy, Puppet, HAProxy, Caddy, Rego, Jsonnet, CUE, Nix, Justfiles and systemd units follow their documentation. They haven't been tried with the real programs.
- HTML that shows spaces through a style sheet in another file can't be recognised.
- It doesn't send anything anywhere.

VS Code itself has **Sort Lines Ascending**, **Join Lines** and **Delete Duplicate Lines**, so they aren't repeated here.

## Develop

```bash
npm install
npm test
```

Press **F5** to try the extension on the files in `examples`. `npm run package` builds the `.vsix`. [docs/architecture.md](docs/architecture.md) explains how it fits together.

## Licence

[MIT](LICENSE)

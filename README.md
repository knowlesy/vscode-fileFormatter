# Simple File Formatter

Remove blank lines, trim spaces and format code, without changing what a file means.

![A TypeScript file after tidying. The message says which lines were left alone](images/screenshots/tidy.png)

- **One command tidies a file:** spaces at the end of lines, long runs of blank lines, the end of the file and mixed line endings.
- **It knows where spaces count.** Multi-line strings, heredocs, YAML text blocks, Markdown code and `<pre>` stay exactly as they are. When it isn't sure, it changes nothing and says why.
- **Whole folders too,** or only the files changed in Git, with a preview first.

## Use it

Click **Tidy** in the status bar and pick what to do. The same commands are in the Command Palette under **Simple File Formatter**.

| Command | What it does |
| --- | --- |
| **Tidy File** | Trims spaces, squeezes blank lines, ends the file with one line break and makes line endings match |
| **Format Code** | Runs the formatter you already have for that language, then tidies |
| **Squeeze Blank Lines** | Shortens runs of blank lines to one, or to the number you set |
| **Remove All Blank Lines** | Removes them all, apart from the ones that count |
| **Remove All Blank Lines, Even Inside Strings** | Removes them all, with no protection. This can change what the file means. |
| **Convert Tabs to Spaces**, **Convert Spaces to Tabs** | Changes the indentation, using the editor's tab size |
| **Find Hidden Characters** | Lists zero-width spaces, non-breaking spaces and similar, and removes the ones you tick |
| **Tidy Folder** | Tidies every file in a folder. Also in the Explorer's right-click menu for folders. |
| **Tidy Files Changed in Git** | Tidies the files Git lists as changed |

Select some lines first to work on those only. **Format Code** and **Find Hidden Characters** always use the whole file.

![The Tidy menu open over an untidy file](images/screenshots/menu.png)

### Many files at once

**Tidy Folder** and **Tidy Files Changed in Git** first count what would change. Then you choose: **Preview** shows every change, and you can untick any before you press **Apply**. **Tidy Now** goes ahead without the preview. Files are saved afterwards, except those that already had unsaved edits.

![The preview for a folder, with each file and its changes](images/screenshots/preview.png)

They skip what `.gitignore` and `files.exclude` hide, links, `.git` and `node_modules`.

## What is protected

| Files | What stays as it is |
| --- | --- |
| JavaScript, TypeScript, Python, Go, Rust, C, C++, Objective-C, C#, Java, Swift, Ruby, PowerShell, SQL, TOML, CSS, SCSS, Less | Strings that run over several lines, with their indentation |
| Shell scripts, Ruby, PowerShell, Dockerfiles | Heredocs and here-strings |
| YAML | Text blocks (`\|` and `>`) and text that runs over several lines |
| Markdown | Code, front matter, HTML blocks, two spaces that make a line break, and one blank line between paragraphs |
| HTML, XML | `<pre>`, `<textarea>`, attribute values, strings in scripts, and any XML text |
| Makefiles, `.ini`, `.properties`, batch files | Spaces at the end of a line, tabs in Makefiles, and `define` blocks |
| JSON, plain text | Nothing needs protecting |
| Any other language, CSV, TSV | Everything. Only a missing line break at the end is added. |
| Patches, PHP and templates such as Handlebars or Jinja | The whole file |

One blank line also stays after a comment at the top of a file, after a line that ends in a backslash, and after a comment in Go, because each of these can count.

## Settings

| Setting | Default | Effect |
| --- | --- | --- |
| `simpleFileFormatter.trimTrailingSpaces` | `true` | Tidying removes spaces and tabs at the end of lines |
| `simpleFileFormatter.squeezeBlankLines` | `true` | Tidying shortens long runs of blank lines |
| `simpleFileFormatter.maxBlankLines` | `1` | How many blank lines in a row to keep. Python keeps 2. |
| `simpleFileFormatter.finalNewline` | `true` | Tidying ends the file with exactly one line break |
| `simpleFileFormatter.lineEndings` | `match` | `match` makes mixed line endings the same, `lf` and `crlf` change them, `keep` leaves them |
| `simpleFileFormatter.tidyOnSave` | `false` | Tidies a file each time you save it |
| `simpleFileFormatter.excludeLanguages` | `[]` | Languages to skip on save and in folders, such as `markdown` |
| `simpleFileFormatter.excludePaths` | `[]` | Files and folders to skip on save and in folders, such as `dist` or `**/*.min.js` |
| `simpleFileFormatter.showStatusBarItem` | `true` | Shows **Tidy** in the status bar |

The first six can also be set for one language, for example `"[markdown]": { "simpleFileFormatter.tidyOnSave": false }`.

An `.editorconfig` file wins over these settings for `trim_trailing_whitespace`, `insert_final_newline`, `end_of_line`, `indent_size` and `tab_width`. Protected text stays protected.

## Good to know

- Files over 5 MB, read-only files and anything in `.git` or `node_modules` are left alone. So are files with a line over 20,000 characters, unless they are JSON or plain text.
- A folder run checks up to 1,000 files and looks through up to 50,000 files and folders to find them. It says so if there are more. It only reads UTF-8 files. Open a file with another encoding to tidy it by itself.
- It reads `.gitignore` files inside the workspace folder, not your global one.
- One undo reverts a command. **Format Code** can take two: one for tidying and one for the formatter.
- After **Tidy Now**, each file has its own undo. After a preview, VS Code treats all the files as one change, so undoing it in one file undoes it in all of them.
- What **Format Code** does to your code is up to the formatter you use.
- Tidying on save skips auto save after a delay, so it never removes a space you just typed.
- When you open a file with mixed line endings, VS Code makes them match, and writes that the next time the file is saved.
- In a folder you haven't trusted (Restricted Mode), VS Code turns Git off, so **Tidy Files Changed in Git** can't list any files. The rest works, but that folder's settings can't turn on tidying when you save.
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

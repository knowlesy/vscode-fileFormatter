# Architecture

The extension answers one question, "which spaces can go?", and lets VS Code make the change. Everything that decides is plain TypeScript with no `vscode` import, so it is tested without a window.

```mermaid
flowchart TD
  subgraph VS Code side
    C[commands.ts<br>open editor] --> T
    R[reveal.ts, hidden.ts<br>hidden characters]
    S[automatic.ts, cursor.ts<br>on save, click out, leave window] --> T
    F[folder.ts<br>many files] --> T
    G[git.ts<br>uncommitted files] --> F
    W[walk.ts, ignore.ts<br>list files] --> F
    E[settings.ts, editorconfig.ts] --> T
    T[tidy.ts<br>document to edits]
  end
  subgraph Decides what may change
    T --> L[languages.ts<br>rules for a file]
    L --> P[protect.ts]
    P --> X[scanner.ts, syntaxes.ts, infra.ts<br>code]
    P --> M[markdown.ts, yaml.ts,<br>markup.ts, linerules.ts]
    P -- guards for each line --> N[plan.ts, indent.ts<br>smallest edits]
  end
  N --> T
```

## How a file is tidied

1. `languages.ts` picks the rules from VS Code's language ID and the file name. Template names such as `.j2` and `.erb` come first. Names such as `nginx.conf` or `Justfile` come before the language ID when VS Code doesn't know the file, or when the name has no extension, because then VS Code guesses the language. A language without rules gets `end`: only a missing line break at the end is added. Patches and templates get `never`.
2. `protect.ts` runs the language's scan. The result has one guard for each line, which says what must stay and why: the spaces at its end, its indentation, the blank line itself, or one blank line of its run.
3. `plan.ts` walks the lines once and makes the smallest edits the guards allow. It also lists what it left alone, for the message.
4. `tidy.ts` turns that into VS Code edits. A command applies them as one undo step.

**Tidy File** checks the file, runs VS Code's own Format Document or Format Selection command, then does the steps above on the result. It uses that command because it picks the formatter the user chose. VS Code closes the undo step after it, so the two parts can't share one.

## Hidden characters

`hidden.ts` finds them and decides what Show Hidden Characters and one or two clicks lead to. `reveal.ts` draws them in every editor on show, and keeps the state: a list of files for "this file", kept with the number of VS Code's main process so that it lasts through Reload Window and no longer, and one user setting for "all files". The list that Show Hidden Characters Settings opens also lights its file, without touching either, so closing it leaves things as they were unless the eye was clicked. VS Code has no double-click event, so two clicks within half a second count as one double click. A single click on the status bar button acts at once. A single click on the eye waits that half second, so the list is still there for a second click.

## Writing many files

`folder.ts` writes a file with nothing unsaved straight to disk (`rewrite.ts`), because `document.save()` runs format on save and other extensions' save steps. VS Code then reads the file again as one change that can be undone. After a preview the files are already changed in the editor, so each is shown for a moment and saved with VS Code's **Save without Formatting**.

## Tidying automatically

`automatic.ts` listens for a save, a change of editor and the window losing focus. It has four rules:

- Only files with unsaved changes are tidied, so looking at a file never changes it.
- If VS Code's own auto save is about to save the file at that moment, the edits go into that save. Otherwise the file would end up unsaved again.
- Auto save after a delay is ignored, because the user may still be typing.
- `cursor.ts` protects the lines with a cursor. VS Code remembers a hidden file's cursor by line number, so when the user comes back it is moved to the same text.

## When a scan isn't sure

The scanner knows quotes, comments, brackets, heredocs and JSX elements, not whole languages. It throws `Unsure`, and the file is left alone, when:

- something is still open at the end of the file, or a string should have ended on its line and didn't
- it meets something that can be read in two ways, such as a slash that may start a regular expression
- a line is longer than 20,000 characters, or the scan takes more than two seconds

A mistake early in a file usually shows up as one of these later on. That is why it gives up on the whole file, and not only on the part after the problem.

## Adding a language

1. Add its quotes and comments to `syntaxes.ts`, or `infra.ts` for infrastructure languages, and a line to `LANGUAGES` in `languages.ts`. If VS Code doesn't know the language by itself, add its file names too.
2. Add examples to `protect.test.ts`, and parts for generated files to `generated.test.ts`.
3. Tidy files in that language, and compare what its own parser reads before and after.

Bicep, Groovy, Puppet, HAProxy, Caddy, Rego, Jsonnet, CUE, Nix, Justfiles and systemd units were only checked against the language's documentation or the source of its parser, because the programs weren't at hand. Their scans give up more readily for that reason. `examples/infra` has a file for each type to check with.

## Patterns

`excludePaths`, `.gitignore` and `.editorconfig` patterns can come from a folder nobody trusts. `glob.ts` matches them step by step, without regular expressions, so a hostile pattern can't freeze VS Code.

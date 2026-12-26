# Architecture

The extension answers one question, "which spaces can go?", and lets VS Code make the change. Everything that decides is plain TypeScript with no `vscode` import, so it is tested without a window.

```mermaid
flowchart TD
  subgraph VS Code side
    C[commands.ts<br>open editor] --> T
    S[extension.ts<br>on save] --> T
    F[folder.ts<br>many files] --> T
    G[git.ts<br>changed files] --> F
    W[walk.ts, ignore.ts<br>list files] --> F
    E[settings.ts, editorconfig.ts] --> T
    T[tidy.ts<br>document to edits]
  end
  subgraph Decides what may change
    T --> L[languages.ts<br>rules for a file]
    L --> P[protect.ts]
    P --> X[scanner.ts, syntaxes.ts<br>code]
    P --> M[markdown.ts, yaml.ts,<br>markup.ts, linerules.ts]
    P -- guards for each line --> N[plan.ts, indent.ts<br>smallest edits]
  end
  N --> T
```

## How a file is tidied

1. `languages.ts` picks the rules from VS Code's language ID and the file name. A language without rules gets `end`: only a missing line break at the end is added. Patches and templates get `never`.
2. `protect.ts` runs the language's scan. The result has one guard for each line, which says what must stay and why: the spaces at its end, its indentation, the blank line itself, or one blank line of its run.
3. `plan.ts` walks the lines once and makes the smallest edits the guards allow. It also lists what it left alone, for the message.
4. `tidy.ts` turns that into VS Code edits. A command applies them as one undo step.

## When a scan isn't sure

The scanner knows quotes, comments, brackets and heredocs, not whole languages. It throws `Unsure`, and the file is left alone, when:

- something is still open at the end of the file, or a string should have ended on its line and didn't
- it meets something that can be read in two ways, such as a slash that may start a regular expression
- a line is longer than 20,000 characters, or the scan takes more than two seconds

A mistake early in a file usually shows up as one of these later on. That is why it gives up on the whole file, and not only on the part after the problem.

## Adding a language

1. Add its quotes and comments to `syntaxes.ts`, and a line to `LANGUAGES` in `languages.ts`.
2. Add examples to `protect.test.ts`, and parts for generated files to `generated.test.ts`.
3. Tidy real files in that language, and compare what its own parser reads before and after. Leave the language out if you can't.

## Patterns

`excludePaths`, `.gitignore` and `.editorconfig` patterns can come from a folder nobody trusts. `glob.ts` matches them step by step, without regular expressions, so a hostile pattern can't freeze VS Code.

# Simple File Formatter

A VS Code extension that tidies files without changing what they mean. **It isn't released yet.**

It will:

- remove blank lines, or squeeze runs of them down to one
- remove trailing spaces, end each file with one newline and make line endings match
- run the formatter VS Code already has for a language, then tidy the result
- convert indentation between tabs and spaces
- do the same for a folder or for the files changed in Git, with a preview first

Whitespace inside multi-line strings, code blocks and similar places will be left alone.

## Licence

[MIT](LICENSE)

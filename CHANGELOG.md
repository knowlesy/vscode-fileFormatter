# Changelog

## 0.1.0 - 2026-12-29

- First release.
- Tidying never changes text it can't be sure of. This covers comment marks and quotes in the text of JSX elements, build files that VS Code calls plain text, `private define` in Makefiles, `<!-->` in HTML, comments in an XML element with nothing else in it, and a Dockerfile heredoc with something joined to its name.
- A setting with a value of the wrong kind counts as its default.
- One click on **Tidy** tidies the file. The menu is a link in its tooltip.
- **Show Hidden Characters** highlights them in the file in front. **Show Hidden Characters Settings** lists them to remove, and can show them in all files. There is an optional status bar button.

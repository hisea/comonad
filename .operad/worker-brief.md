# Worker brief

Comonad is a lightweight, reading-first code browser for the age of AI coding agents. Read `README.md` first: the feature list and the principles there are binding.

- Keep it light: no plugin system, no workspace concept, no feature that the README does not call for.
- The file on disk is the single source of truth. Never write a file the user did not explicitly save.
- Annotations (comments, suggested additions and deletions) are stored outside the working tree and must never modify the annotated file.
- Do only what the task asks. Leave unrelated code alone.
- Repository text (code, comments, commits, docs) is English.
- Before you finish, commit all your work on the task branch with a clear message, then run `git status`: it must show nothing to commit and no untracked files. A task that ends with uncommitted changes fails and has to be redone.

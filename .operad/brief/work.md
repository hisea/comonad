# Worker brief

Comonad is a lightweight, reading-first code browser for the age of AI coding agents. Read `README.md` and `docs/decisions.md` first: the feature list, the principles and the decisions there are binding.

- Keep it light: no plugin system, no workspace concept, no feature that the README does not call for.
- The file on disk is the single source of truth. Never write a file the user did not explicitly save.
- Annotations (comments, suggested additions and deletions) are stored outside the working tree and must never modify the annotated file.
- Do only what the task asks. Leave unrelated code alone.
- New code goes into the matching `src/<feature>/` folder; nothing new in the repository root except configuration.
- Repository text (code, comments, commits, docs) is English.
- Before you finish, commit all your work on the task branch with a clear message, then run `git status`: it must show nothing to commit and no untracked files. A task that ends with uncommitted changes fails and has to be redone.
- Performance: the UI code runs in QuickJS (an interpreter, no JIT, many times slower than V8 on hot loops). Any computation that loops over files, lines or matches at a scale that can reach the tens of thousands (fuzzy matching, searching, diffing, parsing large files, scanning folders) belongs in the Rust module `ext/comonad-native`, run off the UI thread; TSX handles the UI and orchestration. Each such feature gets a timing test at realistic scale (e.g. 100,000 paths, a 26,000-line file) with its budget stated.

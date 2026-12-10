# Comonad

A lightweight, reading-first code browser for the age of AI coding agents.

Agents write the code. You read it, annotate it, and send feedback back — without touching the files.

Website: [comonad.app](https://comonad.app)

> Status: idea stage. Nothing is built yet.

## Why

Much of the time we no longer write code; we read what an agent wrote. Traditional editors are built around writing and are heavy for this: complex UI, feature overload, plugins, slow startup.

## What it does

- **Browse**: file tree, instant code viewing with syntax highlighting and search.
- **Read Markdown**: rendered view for agent-generated plans, specs and reports.
- **Review changes**: see what changed since the last commit, file by file.
- **Follow along**: files reload as they change on disk, so you can watch an agent work.
- **Annotate without editing**: comment on a range, or suggest an addition or deletion, the way you would in a shared document. Annotations live outside the files, so they never conflict with the agent's edits.
- **Send feedback to the agent**: copy all pending annotations as structured text, or let the agent fetch them over MCP.
- **Edit when needed**: manual save only, with clear and timely status when the file on disk differs from what you see.

## Principles

- No plugin system.
- The UI shows code by default; everything else appears on demand.
- Opens instantly; no workspace concept.
- The file on disk is the single source of truth.
- Cross-platform, native.

## Name

A monad models computations that produce effects. A comonad is its dual: a value read from a focus within a context. Agents write; Comonad reads.

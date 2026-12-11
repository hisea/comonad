---
title: Obsidian Markdown, by hand
tags:
  - manual
  - obsidian/vault
aliases: [Obsidian manual]
created: 2026-12-11
draft: false
related: "[[Obsidian manual]]"
---

# Obsidian Markdown, by hand

Open this file in Comonad, in the folder `fixtures/manual` or in the vault
`fixtures/obsidian`, to check Obsidian-flavored Markdown by eye.

## Wikilinks

- A note in the vault: [[Home]]
- With an alias: [[Home|the vault's home]]
- A heading: [[Home#Callouts]]
- A block: [[Home#^home-block]]
- A heading of this file: [[#Inline syntax]]
- Nested folder: [[folder/Note]]
- Names with spaces: [[Note With Spaces]]
- Not there: [[A note that is not here]]
- Standard Markdown: [still works](https://comonad.app)

## Embeds

![[image.png]]

![[image.png|300]]

![[image.png|300x200]]

![[Note]]

![[Note#Heading]]

![[paper.pdf]] and ![[audio.mp3]]

## Callouts

> [!note] Note
> The note's body, with **Markdown** in it.

> [!abstract] Abstract
> An abstract.

> [!summary] Summary
> A summary.

> [!tldr] TL;DR
> Too long; did not read.

> [!info] Info
> Information.

> [!todo] Todo
> Something to do.

> [!tip] Tip
> A tip.

> [!hint] Hint
> A hint.

> [!important] Important
> Important.

> [!success] Success
> It works.

> [!check] Check
> Checked.

> [!done] Done
> Done.

> [!question] Question
> A question.

> [!help] Help
> Help.

> [!faq] FAQ
> An answer.

> [!warning] Warning
> Careful.

> [!caution] Caution
> Caution.

> [!attention] Attention
> Attention.

> [!failure] Failure
> It failed.

> [!fail] Fail
> A failure.

> [!missing] Missing
> Missing.

> [!danger] Danger
> Danger.

> [!error] Error
> An error.

> [!bug] Bug
> A bug.

> [!example] Example
> An example.

> [!quote] Quote
> A quotation.

> [!cite] Cite
> A citation.

> [!unknown] Unknown
> An unknown type is a note.

> [!warning]- Folded
> Press the callout to open this body.

> [!tip]+ Open
> This body starts open, and can be closed.

> [!note] Outer
> Outer body.
> > [!tip] Inner
> > Inner body.
> > > [!warning] Deepest
> > > Deepest body.

## Inline syntax

A ==highlighted phrase== and an inline %%comment that is not shown%% between words.

A comment across lines %%is not shown
either%% and the text goes on.

Tags: #manual #obsidian/vault #nested/tags. A note's `#code` is not a tag.

A block id follows. ^manual-block

- [x] done
- [ ] todo
- [/] partial
- [>] migrated
- [-] cancelled

A footnote[^1] and an inline footnote ^[the inline footnote].

[^1]: The footnote's text.

Inline math $a^2 + b^2 = c^2$ and a block:

$$
\int_0^1 x^2\,dx = \frac{1}{3}
$$

## Properties

The properties above are a table: text, a list, links, a date, a checkbox and
tags as chips. A note whose front matter is not valid YAML shows that block as
written instead.

The end.

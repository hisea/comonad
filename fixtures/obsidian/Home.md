---
title: Vault home
tags:
  - home
  - obsidian/vault
aliases: [Start, Dashboard]
created: 2026-12-11
draft: false
related: "[[Note]]"
---

# Vault Home

A vault of notes for reading Obsidian-flavored Markdown in Comonad.

## Wikilinks

- [[Note]] and [[Note|an alias]]
- [[Note#Heading]] and [[Note#^block-id]]
- [[#Local Heading]]
- [[folder/Note]] and [[folder/Nested]]
- [[Note with spaces]] and [[Note With Spaces]]
- [[Note.md]] and [[folder/Note.md]]
- [[Aliased Note]] names a note by its alias
- [[Missing Note]] is not there
- [Standard Markdown](Note%20With%20Spaces.md) and [spaces](Note With Spaces.md)
- [A note](Note.md) and [a reference][note-ref]
- [A shortcut] to Note
- [[#^local-block]]

[note-ref]: Note.md
[a shortcut]: Note.md

## Local Heading

This paragraph carries a block id. ^local-block

## Embeds

![[image.png]]

![[image.png|300]]

![[image.png|300x200]]

![[Note]]

![[Note#Heading]]

![[Note#^block-id]]

![[paper.pdf]]

![[audio.mp3]]

## Callouts

> [!note] A note
> The body of a note callout.
> It has **markdown** in it.

> [!abstract] Abstract
> Abstract body.

> [!summary] Summary
> Summary body.

> [!tldr] Too long
> TL;DR body.

> [!info] Info
> Info body.

> [!todo] Todo
> Todo body.

> [!tip] Tip
> Tip body.

> [!hint] Hint
> Hint body.

> [!important] Important
> Important body.

> [!success] Success
> Success body.

> [!check] Check
> Check body.

> [!done] Done
> Done body.

> [!question] Question
> Question body.

> [!help] Help
> Help body.

> [!faq] FAQ
> FAQ body.

> [!warning] Warning
> Warning body.

> [!caution] Caution
> Caution body.

> [!attention] Attention
> Attention body.

> [!failure] Failure
> Failure body.

> [!fail] Fail
> Fail body.

> [!missing] Missing
> Missing body.

> [!danger] Danger
> Danger body.

> [!error] Error
> Error body.

> [!bug] Bug
> Bug body.

> [!example] Example
> Example body.

> [!quote] Quote
> Quote body.

> [!cite] Cite
> Cite body.

> [!unknown] Unknown type
> An unknown callout is a note.

> [!warning]- Folded
> This body is collapsed at first.

> [!tip]+ Open
> This body starts open.

> [!note] Outer
> Outer body.
> > [!tip] Inner
> > Inner body.
> > > [!warning] Deepest
> > > Deepest body.

## Inline syntax

A ==highlighted phrase== and an inline %%hidden comment%% between words.

A multi-line comment begins here %%and
continues here%% and ends.

Tags: #home #obsidian/vault #nested/tags.

Not tags: `#code` and [a link](https://example.com/#fragment).

A block marker follows. ^home-block

- [x] done
- [ ] todo
- [/] partial
- [>] migrated
- [-] cancelled

A footnote[^1] and an inline footnote ^[the inline note].

[^1]: The footnote body.

Inline math $x^2 + y^2$ and a block:

$$
a^2 + b^2 = c^2
$$

## Properties and names

This note's aliases are Start and Dashboard; an alias resolves a link.

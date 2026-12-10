---
title: Guide
status: draft
---

# Guide

A short guide with *emphasis*, **strong text** and `inline code`.

## Links

- [Other document](docs/other.md)
- [Its details section](docs/other.md#details)
- [Down to the table](#the-table)
- [The website](https://example.com/page)
- [A missing file](docs/missing.md)
- [Outside the folder](../../README.md)

## Pictures

![A local picture](docs/pic.png)

![A remote picture](https://example.com/remote.png)

## The table

| Name | Kind | Lines |
|------|:----:|------:|
| guide.md | Markdown | 40 |
| big.md | Markdown | 5000 |

## Code

```ts
export function greet(name: string): string {
  return `Hello, ${name}`;
}
```

```mermaid
graph TD
  A --> B
```

> A quote, with a [reference link][ref].

[ref]: https://example.com/ref

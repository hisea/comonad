# A long plan

## Overview

A generated document of 5,000 lines, for timing the rendered view.

## Section 1: the store work

This section describes step 1 of the plan. It keeps the **file on disk** as the source of truth,
and reads it again when it changes; see [the overview](#overview) and `module_1.ts`.

- Read the file and split it into blocks
- Keep each block's source lines
  - nested: map a selection back to its lines
  - nested: re-render only what changed
- Measure step 1 on a large file

| Step | Owner | Estimate |
|------|-------|---------:|
| 1.1 | agent | 2 h |
| 1.2 | reviewer | 2 h |

```ts
export function step1(text: string): number {
  const lines = text.split("\n");
  return lines.filter((l) => l.startsWith("#")).length + 1;
}
```

> Note 1: a quoted remark that spans
> two lines of the source.

1. First, check the result of step 1.
2. Then write it down.

---

## Section 2: the view work

This section describes step 2 of the plan. It keeps the **file on disk** as the source of truth,
and reads it again when it changes; see [the overview](#overview) and `module_2.ts`.

- Read the file and split it into blocks
- Keep each block's source lines
  - nested: map a selection back to its lines
  - nested: re-render only what changed
- Measure step 2 on a large file

| Step | Owner | Estimate |
|------|-------|---------:|
| 2.1 | agent | 3 h |
| 2.2 | reviewer | 3 h |

```ts
export function step2(text: string): number {
  const lines = text.split("\n");
  return lines.filter((l) => l.startsWith("#")).length + 2;
}
```

> Note 2: a quoted remark that spans
> two lines of the source.

1. First, check the result of step 2.
2. Then write it down.

---

## Section 3: the sync work

This section describes step 3 of the plan. It keeps the **file on disk** as the source of truth,
and reads it again when it changes; see [the overview](#overview) and `module_3.ts`.

- Read the file and split it into blocks
- Keep each block's source lines
  - nested: map a selection back to its lines
  - nested: re-render only what changed
- Measure step 3 on a large file

| Step | Owner | Estimate |
|------|-------|---------:|
| 3.1 | agent | 4 h |
| 3.2 | reviewer | 1 h |

```ts
export function step3(text: string): number {
  const lines = text.split("\n");
  return lines.filter((l) => l.startsWith("#")).length + 3;
}
```

> Note 3: a quoted remark that spans
> two lines of the source.

1. First, check the result of step 3.
2. Then write it down.

---

## Section 4: the export work

This section describes step 4 of the plan. It keeps the **file on disk** as the source of truth,
and reads it again when it changes; see [the overview](#overview) and `module_4.ts`.

- Read the file and split it into blocks
- Keep each block's source lines
  - nested: map a selection back to its lines
  - nested: re-render only what changed
- Measure step 4 on a large file

| Step | Owner | Estimate |
|------|-------|---------:|
| 4.1 | agent | 5 h |
| 4.2 | reviewer | 2 h |

```ts
export function step4(text: string): number {
  const lines = text.split("\n");
  return lines.filter((l) => l.startsWith("#")).length + 4;
}
```

> Note 4: a quoted remark that spans
> two lines of the source.

1. First, check the result of step 4.
2. Then write it down.

---

## Section 5: the parser work

This section describes step 5 of the plan. It keeps the **file on disk** as the source of truth,
and reads it again when it changes; see [the overview](#overview) and `module_5.ts`.

- Read the file and split it into blocks
- Keep each block's source lines
  - nested: map a selection back to its lines
  - nested: re-render only what changed
- Measure step 5 on a large file

| Step | Owner | Estimate |
|------|-------|---------:|
| 5.1 | agent | 6 h |
| 5.2 | reviewer | 3 h |

```ts
export function step5(text: string): number {
  const lines = text.split("\n");
  return lines.filter((l) => l.startsWith("#")).length + 5;
}
```

> Note 5: a quoted remark that spans
> two lines of the source.

1. First, check the result of step 5.
2. Then write it down.

---

## Section 6: the store work

This section describes step 6 of the plan. It keeps the **file on disk** as the source of truth,
and reads it again when it changes; see [the overview](#overview) and `module_6.ts`.

- Read the file and split it into blocks
- Keep each block's source lines
  - nested: map a selection back to its lines
  - nested: re-render only what changed
- Measure step 6 on a large file

| Step | Owner | Estimate |
|------|-------|---------:|
| 6.1 | agent | 7 h |
| 6.2 | reviewer | 1 h |

```ts
export function step6(text: string): number {
  const lines = text.split("\n");
  return lines.filter((l) => l.startsWith("#")).length + 6;
}
```

> Note 6: a quoted remark that spans
> two lines of the source.

1. First, check the result of step 6.
2. Then write it down.

---

## Section 7: the view work

This section describes step 7 of the plan. It keeps the **file on disk** as the source of truth,
and reads it again when it changes; see [the overview](#overview) and `module_7.ts`.

- Read the file and split it into blocks
- Keep each block's source lines
  - nested: map a selection back to its lines
  - nested: re-render only what changed
- Measure step 7 on a large file

| Step | Owner | Estimate |
|------|-------|---------:|
| 7.1 | agent | 1 h |
| 7.2 | reviewer | 2 h |

```ts
export function step7(text: string): number {
  const lines = text.split("\n");
  return lines.filter((l) => l.startsWith("#")).length + 7;
}
```

> Note 7: a quoted remark that spans
> two lines of the source.

1. First, check the result of step 7.
2. Then write it down.

---

## Section 8: the sync work

This section describes step 8 of the plan. It keeps the **file on disk** as the source of truth,
and reads it again when it changes; see [the overview](#overview) and `module_8.ts`.

- Read the file and split it into blocks
- Keep each block's source lines
  - nested: map a selection back to its lines
  - nested: re-render only what changed
- Measure step 8 on a large file

| Step | Owner | Estimate |
|------|-------|---------:|
| 8.1 | agent | 2 h |
| 8.2 | reviewer | 3 h |

```ts
export function step8(text: string): number {
  const lines = text.split("\n");
  return lines.filter((l) => l.startsWith("#")).length + 8;
}
```

> Note 8: a quoted remark that spans
> two lines of the source.

1. First, check the result of step 8.
2. Then write it down.

---

## Section 9: the export work

This section describes step 9 of the plan. It keeps the **file on disk** as the source of truth,
and reads it again when it changes; see [the overview](#overview) and `module_9.ts`.

- Read the file and split it into blocks
- Keep each block's source lines
  - nested: map a selection back to its lines
  - nested: re-render only what changed
- Measure step 9 on a large file

| Step | Owner | Estimate |
|------|-------|---------:|
| 9.1 | agent | 3 h |
| 9.2 | reviewer | 1 h |

```ts
export function step9(text: string): number {
  const lines = text.split("\n");
  return lines.filter((l) => l.startsWith("#")).length + 9;
}
```

> Note 9: a quoted remark that spans
> two lines of the source.

1. First, check the result of step 9.
2. Then write it down.

---

## Section 10: the parser work

This section describes step 10 of the plan. It keeps the **file on disk** as the source of truth,
and reads it again when it changes; see [the overview](#overview) and `module_10.ts`.

- Read the file and split it into blocks
- Keep each block's source lines
  - nested: map a selection back to its lines
  - nested: re-render only what changed
- Measure step 10 on a large file

| Step | Owner | Estimate |
|------|-------|---------:|
| 10.1 | agent | 4 h |
| 10.2 | reviewer | 2 h |

```ts
export function step10(text: string): number {
  const lines = text.split("\n");
  return lines.filter((l) => l.startsWith("#")).length + 10;
}
```

> Note 10: a quoted remark that spans
> two lines of the source.

1. First, check the result of step 10.
2. Then write it down.

---

## Section 11: the store work

This section describes step 11 of the plan. It keeps the **file on disk** as the source of truth,
and reads it again when it changes; see [the overview](#overview) and `module_11.ts`.

- Read the file and split it into blocks
- Keep each block's source lines
  - nested: map a selection back to its lines
  - nested: re-render only what changed
- Measure step 11 on a large file

| Step | Owner | Estimate |
|------|-------|---------:|
| 11.1 | agent | 5 h |
| 11.2 | reviewer | 3 h |

```ts
export function step11(text: string): number {
  const lines = text.split("\n");
  return lines.filter((l) => l.startsWith("#")).length + 11;
}
```

> Note 11: a quoted remark that spans
> two lines of the source.

1. First, check the result of step 11.
2. Then write it down.

---

## Section 12: the view work

This section describes step 12 of the plan. It keeps the **file on disk** as the source of truth,
and reads it again when it changes; see [the overview](#overview) and `module_12.ts`.

- Read the file and split it into blocks
- Keep each block's source lines
  - nested: map a selection back to its lines
  - nested: re-render only what changed
- Measure step 12 on a large file

| Step | Owner | Estimate |
|------|-------|---------:|
| 12.1 | agent | 6 h |
| 12.2 | reviewer | 1 h |

```ts
export function step12(text: string): number {
  const lines = text.split("\n");
  return lines.filter((l) => l.startsWith("#")).length + 12;
}
```

> Note 12: a quoted remark that spans
> two lines of the source.

1. First, check the result of step 12.
2. Then write it down.

---

## Section 13: the sync work

This section describes step 13 of the plan. It keeps the **file on disk** as the source of truth,
and reads it again when it changes; see [the overview](#overview) and `module_13.ts`.

- Read the file and split it into blocks
- Keep each block's source lines
  - nested: map a selection back to its lines
  - nested: re-render only what changed
- Measure step 13 on a large file

| Step | Owner | Estimate |
|------|-------|---------:|
| 13.1 | agent | 7 h |
| 13.2 | reviewer | 2 h |

```ts
export function step13(text: string): number {
  const lines = text.split("\n");
  return lines.filter((l) => l.startsWith("#")).length + 13;
}
```

> Note 13: a quoted remark that spans
> two lines of the source.

1. First, check the result of step 13.
2. Then write it down.

---

## Section 14: the export work

This section describes step 14 of the plan. It keeps the **file on disk** as the source of truth,
and reads it again when it changes; see [the overview](#overview) and `module_14.ts`.

- Read the file and split it into blocks
- Keep each block's source lines
  - nested: map a selection back to its lines
  - nested: re-render only what changed
- Measure step 14 on a large file

| Step | Owner | Estimate |
|------|-------|---------:|
| 14.1 | agent | 1 h |
| 14.2 | reviewer | 3 h |

```ts
export function step14(text: string): number {
  const lines = text.split("\n");
  return lines.filter((l) => l.startsWith("#")).length + 14;
}
```

> Note 14: a quoted remark that spans
> two lines of the source.

1. First, check the result of step 14.
2. Then write it down.

---

## Section 15: the parser work

This section describes step 15 of the plan. It keeps the **file on disk** as the source of truth,
and reads it again when it changes; see [the overview](#overview) and `module_15.ts`.

- Read the file and split it into blocks
- Keep each block's source lines
  - nested: map a selection back to its lines
  - nested: re-render only what changed
- Measure step 15 on a large file

| Step | Owner | Estimate |
|------|-------|---------:|
| 15.1 | agent | 2 h |
| 15.2 | reviewer | 1 h |

```ts
export function step15(text: string): number {
  const lines = text.split("\n");
  return lines.filter((l) => l.startsWith("#")).length + 15;
}
```

> Note 15: a quoted remark that spans
> two lines of the source.

1. First, check the result of step 15.
2. Then write it down.

---

## Section 16: the store work

This section describes step 16 of the plan. It keeps the **file on disk** as the source of truth,
and reads it again when it changes; see [the overview](#overview) and `module_16.ts`.

- Read the file and split it into blocks
- Keep each block's source lines
  - nested: map a selection back to its lines
  - nested: re-render only what changed
- Measure step 16 on a large file

| Step | Owner | Estimate |
|------|-------|---------:|
| 16.1 | agent | 3 h |
| 16.2 | reviewer | 2 h |

```ts
export function step16(text: string): number {
  const lines = text.split("\n");
  return lines.filter((l) => l.startsWith("#")).length + 16;
}
```

> Note 16: a quoted remark that spans
> two lines of the source.

1. First, check the result of step 16.
2. Then write it down.

---

## Section 17: the view work

This section describes step 17 of the plan. It keeps the **file on disk** as the source of truth,
and reads it again when it changes; see [the overview](#overview) and `module_17.ts`.

- Read the file and split it into blocks
- Keep each block's source lines
  - nested: map a selection back to its lines
  - nested: re-render only what changed
- Measure step 17 on a large file

| Step | Owner | Estimate |
|------|-------|---------:|
| 17.1 | agent | 4 h |
| 17.2 | reviewer | 3 h |

```ts
export function step17(text: string): number {
  const lines = text.split("\n");
  return lines.filter((l) => l.startsWith("#")).length + 17;
}
```

> Note 17: a quoted remark that spans
> two lines of the source.

1. First, check the result of step 17.
2. Then write it down.

---

## Section 18: the sync work

This section describes step 18 of the plan. It keeps the **file on disk** as the source of truth,
and reads it again when it changes; see [the overview](#overview) and `module_18.ts`.

- Read the file and split it into blocks
- Keep each block's source lines
  - nested: map a selection back to its lines
  - nested: re-render only what changed
- Measure step 18 on a large file

| Step | Owner | Estimate |
|------|-------|---------:|
| 18.1 | agent | 5 h |
| 18.2 | reviewer | 1 h |

```ts
export function step18(text: string): number {
  const lines = text.split("\n");
  return lines.filter((l) => l.startsWith("#")).length + 18;
}
```

> Note 18: a quoted remark that spans
> two lines of the source.

1. First, check the result of step 18.
2. Then write it down.

---

## Section 19: the export work

This section describes step 19 of the plan. It keeps the **file on disk** as the source of truth,
and reads it again when it changes; see [the overview](#overview) and `module_19.ts`.

- Read the file and split it into blocks
- Keep each block's source lines
  - nested: map a selection back to its lines
  - nested: re-render only what changed
- Measure step 19 on a large file

| Step | Owner | Estimate |
|------|-------|---------:|
| 19.1 | agent | 6 h |
| 19.2 | reviewer | 2 h |

```ts
export function step19(text: string): number {
  const lines = text.split("\n");
  return lines.filter((l) => l.startsWith("#")).length + 19;
}
```

> Note 19: a quoted remark that spans
> two lines of the source.

1. First, check the result of step 19.
2. Then write it down.

---

## Section 20: the parser work

This section describes step 20 of the plan. It keeps the **file on disk** as the source of truth,
and reads it again when it changes; see [the overview](#overview) and `module_20.ts`.

- Read the file and split it into blocks
- Keep each block's source lines
  - nested: map a selection back to its lines
  - nested: re-render only what changed
- Measure step 20 on a large file

| Step | Owner | Estimate |
|------|-------|---------:|
| 20.1 | agent | 7 h |
| 20.2 | reviewer | 3 h |

```ts
export function step20(text: string): number {
  const lines = text.split("\n");
  return lines.filter((l) => l.startsWith("#")).length + 20;
}
```

> Note 20: a quoted remark that spans
> two lines of the source.

1. First, check the result of step 20.
2. Then write it down.

---

## Section 21: the store work

This section describes step 21 of the plan. It keeps the **file on disk** as the source of truth,
and reads it again when it changes; see [the overview](#overview) and `module_21.ts`.

- Read the file and split it into blocks
- Keep each block's source lines
  - nested: map a selection back to its lines
  - nested: re-render only what changed
- Measure step 21 on a large file

| Step | Owner | Estimate |
|------|-------|---------:|
| 21.1 | agent | 1 h |
| 21.2 | reviewer | 1 h |

```ts
export function step21(text: string): number {
  const lines = text.split("\n");
  return lines.filter((l) => l.startsWith("#")).length + 21;
}
```

> Note 21: a quoted remark that spans
> two lines of the source.

1. First, check the result of step 21.
2. Then write it down.

---

## Section 22: the view work

This section describes step 22 of the plan. It keeps the **file on disk** as the source of truth,
and reads it again when it changes; see [the overview](#overview) and `module_22.ts`.

- Read the file and split it into blocks
- Keep each block's source lines
  - nested: map a selection back to its lines
  - nested: re-render only what changed
- Measure step 22 on a large file

| Step | Owner | Estimate |
|------|-------|---------:|
| 22.1 | agent | 2 h |
| 22.2 | reviewer | 2 h |

```ts
export function step22(text: string): number {
  const lines = text.split("\n");
  return lines.filter((l) => l.startsWith("#")).length + 22;
}
```

> Note 22: a quoted remark that spans
> two lines of the source.

1. First, check the result of step 22.
2. Then write it down.

---

## Section 23: the sync work

This section describes step 23 of the plan. It keeps the **file on disk** as the source of truth,
and reads it again when it changes; see [the overview](#overview) and `module_23.ts`.

- Read the file and split it into blocks
- Keep each block's source lines
  - nested: map a selection back to its lines
  - nested: re-render only what changed
- Measure step 23 on a large file

| Step | Owner | Estimate |
|------|-------|---------:|
| 23.1 | agent | 3 h |
| 23.2 | reviewer | 3 h |

```ts
export function step23(text: string): number {
  const lines = text.split("\n");
  return lines.filter((l) => l.startsWith("#")).length + 23;
}
```

> Note 23: a quoted remark that spans
> two lines of the source.

1. First, check the result of step 23.
2. Then write it down.

---

## Section 24: the export work

This section describes step 24 of the plan. It keeps the **file on disk** as the source of truth,
and reads it again when it changes; see [the overview](#overview) and `module_24.ts`.

- Read the file and split it into blocks
- Keep each block's source lines
  - nested: map a selection back to its lines
  - nested: re-render only what changed
- Measure step 24 on a large file

| Step | Owner | Estimate |
|------|-------|---------:|
| 24.1 | agent | 4 h |
| 24.2 | reviewer | 1 h |

```ts
export function step24(text: string): number {
  const lines = text.split("\n");
  return lines.filter((l) => l.startsWith("#")).length + 24;
}
```

> Note 24: a quoted remark that spans
> two lines of the source.

1. First, check the result of step 24.
2. Then write it down.

---

## Section 25: the parser work

This section describes step 25 of the plan. It keeps the **file on disk** as the source of truth,
and reads it again when it changes; see [the overview](#overview) and `module_25.ts`.

- Read the file and split it into blocks
- Keep each block's source lines
  - nested: map a selection back to its lines
  - nested: re-render only what changed
- Measure step 25 on a large file

| Step | Owner | Estimate |
|------|-------|---------:|
| 25.1 | agent | 5 h |
| 25.2 | reviewer | 2 h |

```ts
export function step25(text: string): number {
  const lines = text.split("\n");
  return lines.filter((l) => l.startsWith("#")).length + 25;
}
```

> Note 25: a quoted remark that spans
> two lines of the source.

1. First, check the result of step 25.
2. Then write it down.

---

## Section 26: the store work

This section describes step 26 of the plan. It keeps the **file on disk** as the source of truth,
and reads it again when it changes; see [the overview](#overview) and `module_26.ts`.

- Read the file and split it into blocks
- Keep each block's source lines
  - nested: map a selection back to its lines
  - nested: re-render only what changed
- Measure step 26 on a large file

| Step | Owner | Estimate |
|------|-------|---------:|
| 26.1 | agent | 6 h |
| 26.2 | reviewer | 3 h |

```ts
export function step26(text: string): number {
  const lines = text.split("\n");
  return lines.filter((l) => l.startsWith("#")).length + 26;
}
```

> Note 26: a quoted remark that spans
> two lines of the source.

1. First, check the result of step 26.
2. Then write it down.

---

## Section 27: the view work

This section describes step 27 of the plan. It keeps the **file on disk** as the source of truth,
and reads it again when it changes; see [the overview](#overview) and `module_27.ts`.

- Read the file and split it into blocks
- Keep each block's source lines
  - nested: map a selection back to its lines
  - nested: re-render only what changed
- Measure step 27 on a large file

| Step | Owner | Estimate |
|------|-------|---------:|
| 27.1 | agent | 7 h |
| 27.2 | reviewer | 1 h |

```ts
export function step27(text: string): number {
  const lines = text.split("\n");
  return lines.filter((l) => l.startsWith("#")).length + 27;
}
```

> Note 27: a quoted remark that spans
> two lines of the source.

1. First, check the result of step 27.
2. Then write it down.

---

## Section 28: the sync work

This section describes step 28 of the plan. It keeps the **file on disk** as the source of truth,
and reads it again when it changes; see [the overview](#overview) and `module_28.ts`.

- Read the file and split it into blocks
- Keep each block's source lines
  - nested: map a selection back to its lines
  - nested: re-render only what changed
- Measure step 28 on a large file

| Step | Owner | Estimate |
|------|-------|---------:|
| 28.1 | agent | 1 h |
| 28.2 | reviewer | 2 h |

```ts
export function step28(text: string): number {
  const lines = text.split("\n");
  return lines.filter((l) => l.startsWith("#")).length + 28;
}
```

> Note 28: a quoted remark that spans
> two lines of the source.

1. First, check the result of step 28.
2. Then write it down.

---

## Section 29: the export work

This section describes step 29 of the plan. It keeps the **file on disk** as the source of truth,
and reads it again when it changes; see [the overview](#overview) and `module_29.ts`.

- Read the file and split it into blocks
- Keep each block's source lines
  - nested: map a selection back to its lines
  - nested: re-render only what changed
- Measure step 29 on a large file

| Step | Owner | Estimate |
|------|-------|---------:|
| 29.1 | agent | 2 h |
| 29.2 | reviewer | 3 h |

```ts
export function step29(text: string): number {
  const lines = text.split("\n");
  return lines.filter((l) => l.startsWith("#")).length + 29;
}
```

> Note 29: a quoted remark that spans
> two lines of the source.

1. First, check the result of step 29.
2. Then write it down.

---

## Section 30: the parser work

This section describes step 30 of the plan. It keeps the **file on disk** as the source of truth,
and reads it again when it changes; see [the overview](#overview) and `module_30.ts`.

- Read the file and split it into blocks
- Keep each block's source lines
  - nested: map a selection back to its lines
  - nested: re-render only what changed
- Measure step 30 on a large file

| Step | Owner | Estimate |
|------|-------|---------:|
| 30.1 | agent | 3 h |
| 30.2 | reviewer | 1 h |

```ts
export function step30(text: string): number {
  const lines = text.split("\n");
  return lines.filter((l) => l.startsWith("#")).length + 30;
}
```

> Note 30: a quoted remark that spans
> two lines of the source.

1. First, check the result of step 30.
2. Then write it down.

---

## Section 31: the store work

This section describes step 31 of the plan. It keeps the **file on disk** as the source of truth,
and reads it again when it changes; see [the overview](#overview) and `module_31.ts`.

- Read the file and split it into blocks
- Keep each block's source lines
  - nested: map a selection back to its lines
  - nested: re-render only what changed
- Measure step 31 on a large file

| Step | Owner | Estimate |
|------|-------|---------:|
| 31.1 | agent | 4 h |
| 31.2 | reviewer | 2 h |

```ts
export function step31(text: string): number {
  const lines = text.split("\n");
  return lines.filter((l) => l.startsWith("#")).length + 31;
}
```

> Note 31: a quoted remark that spans
> two lines of the source.

1. First, check the result of step 31.
2. Then write it down.

---

## Section 32: the view work

This section describes step 32 of the plan. It keeps the **file on disk** as the source of truth,
and reads it again when it changes; see [the overview](#overview) and `module_32.ts`.

- Read the file and split it into blocks
- Keep each block's source lines
  - nested: map a selection back to its lines
  - nested: re-render only what changed
- Measure step 32 on a large file

| Step | Owner | Estimate |
|------|-------|---------:|
| 32.1 | agent | 5 h |
| 32.2 | reviewer | 3 h |

```ts
export function step32(text: string): number {
  const lines = text.split("\n");
  return lines.filter((l) => l.startsWith("#")).length + 32;
}
```

> Note 32: a quoted remark that spans
> two lines of the source.

1. First, check the result of step 32.
2. Then write it down.

---

## Section 33: the sync work

This section describes step 33 of the plan. It keeps the **file on disk** as the source of truth,
and reads it again when it changes; see [the overview](#overview) and `module_33.ts`.

- Read the file and split it into blocks
- Keep each block's source lines
  - nested: map a selection back to its lines
  - nested: re-render only what changed
- Measure step 33 on a large file

| Step | Owner | Estimate |
|------|-------|---------:|
| 33.1 | agent | 6 h |
| 33.2 | reviewer | 1 h |

```ts
export function step33(text: string): number {
  const lines = text.split("\n");
  return lines.filter((l) => l.startsWith("#")).length + 33;
}
```

> Note 33: a quoted remark that spans
> two lines of the source.

1. First, check the result of step 33.
2. Then write it down.

---

## Section 34: the export work

This section describes step 34 of the plan. It keeps the **file on disk** as the source of truth,
and reads it again when it changes; see [the overview](#overview) and `module_34.ts`.

- Read the file and split it into blocks
- Keep each block's source lines
  - nested: map a selection back to its lines
  - nested: re-render only what changed
- Measure step 34 on a large file

| Step | Owner | Estimate |
|------|-------|---------:|
| 34.1 | agent | 7 h |
| 34.2 | reviewer | 2 h |

```ts
export function step34(text: string): number {
  const lines = text.split("\n");
  return lines.filter((l) => l.startsWith("#")).length + 34;
}
```

> Note 34: a quoted remark that spans
> two lines of the source.

1. First, check the result of step 34.
2. Then write it down.

---

## Section 35: the parser work

This section describes step 35 of the plan. It keeps the **file on disk** as the source of truth,
and reads it again when it changes; see [the overview](#overview) and `module_35.ts`.

- Read the file and split it into blocks
- Keep each block's source lines
  - nested: map a selection back to its lines
  - nested: re-render only what changed
- Measure step 35 on a large file

| Step | Owner | Estimate |
|------|-------|---------:|
| 35.1 | agent | 1 h |
| 35.2 | reviewer | 3 h |

```ts
export function step35(text: string): number {
  const lines = text.split("\n");
  return lines.filter((l) => l.startsWith("#")).length + 35;
}
```

> Note 35: a quoted remark that spans
> two lines of the source.

1. First, check the result of step 35.
2. Then write it down.

---

## Section 36: the store work

This section describes step 36 of the plan. It keeps the **file on disk** as the source of truth,
and reads it again when it changes; see [the overview](#overview) and `module_36.ts`.

- Read the file and split it into blocks
- Keep each block's source lines
  - nested: map a selection back to its lines
  - nested: re-render only what changed
- Measure step 36 on a large file

| Step | Owner | Estimate |
|------|-------|---------:|
| 36.1 | agent | 2 h |
| 36.2 | reviewer | 1 h |

```ts
export function step36(text: string): number {
  const lines = text.split("\n");
  return lines.filter((l) => l.startsWith("#")).length + 36;
}
```

> Note 36: a quoted remark that spans
> two lines of the source.

1. First, check the result of step 36.
2. Then write it down.

---

## Section 37: the view work

This section describes step 37 of the plan. It keeps the **file on disk** as the source of truth,
and reads it again when it changes; see [the overview](#overview) and `module_37.ts`.

- Read the file and split it into blocks
- Keep each block's source lines
  - nested: map a selection back to its lines
  - nested: re-render only what changed
- Measure step 37 on a large file

| Step | Owner | Estimate |
|------|-------|---------:|
| 37.1 | agent | 3 h |
| 37.2 | reviewer | 2 h |

```ts
export function step37(text: string): number {
  const lines = text.split("\n");
  return lines.filter((l) => l.startsWith("#")).length + 37;
}
```

> Note 37: a quoted remark that spans
> two lines of the source.

1. First, check the result of step 37.
2. Then write it down.

---

## Section 38: the sync work

This section describes step 38 of the plan. It keeps the **file on disk** as the source of truth,
and reads it again when it changes; see [the overview](#overview) and `module_38.ts`.

- Read the file and split it into blocks
- Keep each block's source lines
  - nested: map a selection back to its lines
  - nested: re-render only what changed
- Measure step 38 on a large file

| Step | Owner | Estimate |
|------|-------|---------:|
| 38.1 | agent | 4 h |
| 38.2 | reviewer | 3 h |

```ts
export function step38(text: string): number {
  const lines = text.split("\n");
  return lines.filter((l) => l.startsWith("#")).length + 38;
}
```

> Note 38: a quoted remark that spans
> two lines of the source.

1. First, check the result of step 38.
2. Then write it down.

---

## Section 39: the export work

This section describes step 39 of the plan. It keeps the **file on disk** as the source of truth,
and reads it again when it changes; see [the overview](#overview) and `module_39.ts`.

- Read the file and split it into blocks
- Keep each block's source lines
  - nested: map a selection back to its lines
  - nested: re-render only what changed
- Measure step 39 on a large file

| Step | Owner | Estimate |
|------|-------|---------:|
| 39.1 | agent | 5 h |
| 39.2 | reviewer | 1 h |

```ts
export function step39(text: string): number {
  const lines = text.split("\n");
  return lines.filter((l) => l.startsWith("#")).length + 39;
}
```

> Note 39: a quoted remark that spans
> two lines of the source.

1. First, check the result of step 39.
2. Then write it down.

---

## Section 40: the parser work

This section describes step 40 of the plan. It keeps the **file on disk** as the source of truth,
and reads it again when it changes; see [the overview](#overview) and `module_40.ts`.

- Read the file and split it into blocks
- Keep each block's source lines
  - nested: map a selection back to its lines
  - nested: re-render only what changed
- Measure step 40 on a large file

| Step | Owner | Estimate |
|------|-------|---------:|
| 40.1 | agent | 6 h |
| 40.2 | reviewer | 2 h |

```ts
export function step40(text: string): number {
  const lines = text.split("\n");
  return lines.filter((l) => l.startsWith("#")).length + 40;
}
```

> Note 40: a quoted remark that spans
> two lines of the source.

1. First, check the result of step 40.
2. Then write it down.

---

## Section 41: the store work

This section describes step 41 of the plan. It keeps the **file on disk** as the source of truth,
and reads it again when it changes; see [the overview](#overview) and `module_41.ts`.

- Read the file and split it into blocks
- Keep each block's source lines
  - nested: map a selection back to its lines
  - nested: re-render only what changed
- Measure step 41 on a large file

| Step | Owner | Estimate |
|------|-------|---------:|
| 41.1 | agent | 7 h |
| 41.2 | reviewer | 3 h |

```ts
export function step41(text: string): number {
  const lines = text.split("\n");
  return lines.filter((l) => l.startsWith("#")).length + 41;
}
```

> Note 41: a quoted remark that spans
> two lines of the source.

1. First, check the result of step 41.
2. Then write it down.

---

## Section 42: the view work

This section describes step 42 of the plan. It keeps the **file on disk** as the source of truth,
and reads it again when it changes; see [the overview](#overview) and `module_42.ts`.

- Read the file and split it into blocks
- Keep each block's source lines
  - nested: map a selection back to its lines
  - nested: re-render only what changed
- Measure step 42 on a large file

| Step | Owner | Estimate |
|------|-------|---------:|
| 42.1 | agent | 1 h |
| 42.2 | reviewer | 1 h |

```ts
export function step42(text: string): number {
  const lines = text.split("\n");
  return lines.filter((l) => l.startsWith("#")).length + 42;
}
```

> Note 42: a quoted remark that spans
> two lines of the source.

1. First, check the result of step 42.
2. Then write it down.

---

## Section 43: the sync work

This section describes step 43 of the plan. It keeps the **file on disk** as the source of truth,
and reads it again when it changes; see [the overview](#overview) and `module_43.ts`.

- Read the file and split it into blocks
- Keep each block's source lines
  - nested: map a selection back to its lines
  - nested: re-render only what changed
- Measure step 43 on a large file

| Step | Owner | Estimate |
|------|-------|---------:|
| 43.1 | agent | 2 h |
| 43.2 | reviewer | 2 h |

```ts
export function step43(text: string): number {
  const lines = text.split("\n");
  return lines.filter((l) => l.startsWith("#")).length + 43;
}
```

> Note 43: a quoted remark that spans
> two lines of the source.

1. First, check the result of step 43.
2. Then write it down.

---

## Section 44: the export work

This section describes step 44 of the plan. It keeps the **file on disk** as the source of truth,
and reads it again when it changes; see [the overview](#overview) and `module_44.ts`.

- Read the file and split it into blocks
- Keep each block's source lines
  - nested: map a selection back to its lines
  - nested: re-render only what changed
- Measure step 44 on a large file

| Step | Owner | Estimate |
|------|-------|---------:|
| 44.1 | agent | 3 h |
| 44.2 | reviewer | 3 h |

```ts
export function step44(text: string): number {
  const lines = text.split("\n");
  return lines.filter((l) => l.startsWith("#")).length + 44;
}
```

> Note 44: a quoted remark that spans
> two lines of the source.

1. First, check the result of step 44.
2. Then write it down.

---

## Section 45: the parser work

This section describes step 45 of the plan. It keeps the **file on disk** as the source of truth,
and reads it again when it changes; see [the overview](#overview) and `module_45.ts`.

- Read the file and split it into blocks
- Keep each block's source lines
  - nested: map a selection back to its lines
  - nested: re-render only what changed
- Measure step 45 on a large file

| Step | Owner | Estimate |
|------|-------|---------:|
| 45.1 | agent | 4 h |
| 45.2 | reviewer | 1 h |

```ts
export function step45(text: string): number {
  const lines = text.split("\n");
  return lines.filter((l) => l.startsWith("#")).length + 45;
}
```

> Note 45: a quoted remark that spans
> two lines of the source.

1. First, check the result of step 45.
2. Then write it down.

---

## Section 46: the store work

This section describes step 46 of the plan. It keeps the **file on disk** as the source of truth,
and reads it again when it changes; see [the overview](#overview) and `module_46.ts`.

- Read the file and split it into blocks
- Keep each block's source lines
  - nested: map a selection back to its lines
  - nested: re-render only what changed
- Measure step 46 on a large file

| Step | Owner | Estimate |
|------|-------|---------:|
| 46.1 | agent | 5 h |
| 46.2 | reviewer | 2 h |

```ts
export function step46(text: string): number {
  const lines = text.split("\n");
  return lines.filter((l) => l.startsWith("#")).length + 46;
}
```

> Note 46: a quoted remark that spans
> two lines of the source.

1. First, check the result of step 46.
2. Then write it down.

---

## Section 47: the view work

This section describes step 47 of the plan. It keeps the **file on disk** as the source of truth,
and reads it again when it changes; see [the overview](#overview) and `module_47.ts`.

- Read the file and split it into blocks
- Keep each block's source lines
  - nested: map a selection back to its lines
  - nested: re-render only what changed
- Measure step 47 on a large file

| Step | Owner | Estimate |
|------|-------|---------:|
| 47.1 | agent | 6 h |
| 47.2 | reviewer | 3 h |

```ts
export function step47(text: string): number {
  const lines = text.split("\n");
  return lines.filter((l) => l.startsWith("#")).length + 47;
}
```

> Note 47: a quoted remark that spans
> two lines of the source.

1. First, check the result of step 47.
2. Then write it down.

---

## Section 48: the sync work

This section describes step 48 of the plan. It keeps the **file on disk** as the source of truth,
and reads it again when it changes; see [the overview](#overview) and `module_48.ts`.

- Read the file and split it into blocks
- Keep each block's source lines
  - nested: map a selection back to its lines
  - nested: re-render only what changed
- Measure step 48 on a large file

| Step | Owner | Estimate |
|------|-------|---------:|
| 48.1 | agent | 7 h |
| 48.2 | reviewer | 1 h |

```ts
export function step48(text: string): number {
  const lines = text.split("\n");
  return lines.filter((l) => l.startsWith("#")).length + 48;
}
```

> Note 48: a quoted remark that spans
> two lines of the source.

1. First, check the result of step 48.
2. Then write it down.

---

## Section 49: the export work

This section describes step 49 of the plan. It keeps the **file on disk** as the source of truth,
and reads it again when it changes; see [the overview](#overview) and `module_49.ts`.

- Read the file and split it into blocks
- Keep each block's source lines
  - nested: map a selection back to its lines
  - nested: re-render only what changed
- Measure step 49 on a large file

| Step | Owner | Estimate |
|------|-------|---------:|
| 49.1 | agent | 1 h |
| 49.2 | reviewer | 2 h |

```ts
export function step49(text: string): number {
  const lines = text.split("\n");
  return lines.filter((l) => l.startsWith("#")).length + 49;
}
```

> Note 49: a quoted remark that spans
> two lines of the source.

1. First, check the result of step 49.
2. Then write it down.

---

## Section 50: the parser work

This section describes step 50 of the plan. It keeps the **file on disk** as the source of truth,
and reads it again when it changes; see [the overview](#overview) and `module_50.ts`.

- Read the file and split it into blocks
- Keep each block's source lines
  - nested: map a selection back to its lines
  - nested: re-render only what changed
- Measure step 50 on a large file

| Step | Owner | Estimate |
|------|-------|---------:|
| 50.1 | agent | 2 h |
| 50.2 | reviewer | 3 h |

```ts
export function step50(text: string): number {
  const lines = text.split("\n");
  return lines.filter((l) => l.startsWith("#")).length + 50;
}
```

> Note 50: a quoted remark that spans
> two lines of the source.

1. First, check the result of step 50.
2. Then write it down.

---

## Section 51: the store work

This section describes step 51 of the plan. It keeps the **file on disk** as the source of truth,
and reads it again when it changes; see [the overview](#overview) and `module_51.ts`.

- Read the file and split it into blocks
- Keep each block's source lines
  - nested: map a selection back to its lines
  - nested: re-render only what changed
- Measure step 51 on a large file

| Step | Owner | Estimate |
|------|-------|---------:|
| 51.1 | agent | 3 h |
| 51.2 | reviewer | 1 h |

```ts
export function step51(text: string): number {
  const lines = text.split("\n");
  return lines.filter((l) => l.startsWith("#")).length + 51;
}
```

> Note 51: a quoted remark that spans
> two lines of the source.

1. First, check the result of step 51.
2. Then write it down.

---

## Section 52: the view work

This section describes step 52 of the plan. It keeps the **file on disk** as the source of truth,
and reads it again when it changes; see [the overview](#overview) and `module_52.ts`.

- Read the file and split it into blocks
- Keep each block's source lines
  - nested: map a selection back to its lines
  - nested: re-render only what changed
- Measure step 52 on a large file

| Step | Owner | Estimate |
|------|-------|---------:|
| 52.1 | agent | 4 h |
| 52.2 | reviewer | 2 h |

```ts
export function step52(text: string): number {
  const lines = text.split("\n");
  return lines.filter((l) => l.startsWith("#")).length + 52;
}
```

> Note 52: a quoted remark that spans
> two lines of the source.

1. First, check the result of step 52.
2. Then write it down.

---

## Section 53: the sync work

This section describes step 53 of the plan. It keeps the **file on disk** as the source of truth,
and reads it again when it changes; see [the overview](#overview) and `module_53.ts`.

- Read the file and split it into blocks
- Keep each block's source lines
  - nested: map a selection back to its lines
  - nested: re-render only what changed
- Measure step 53 on a large file

| Step | Owner | Estimate |
|------|-------|---------:|
| 53.1 | agent | 5 h |
| 53.2 | reviewer | 3 h |

```ts
export function step53(text: string): number {
  const lines = text.split("\n");
  return lines.filter((l) => l.startsWith("#")).length + 53;
}
```

> Note 53: a quoted remark that spans
> two lines of the source.

1. First, check the result of step 53.
2. Then write it down.

---

## Section 54: the export work

This section describes step 54 of the plan. It keeps the **file on disk** as the source of truth,
and reads it again when it changes; see [the overview](#overview) and `module_54.ts`.

- Read the file and split it into blocks
- Keep each block's source lines
  - nested: map a selection back to its lines
  - nested: re-render only what changed
- Measure step 54 on a large file

| Step | Owner | Estimate |
|------|-------|---------:|
| 54.1 | agent | 6 h |
| 54.2 | reviewer | 1 h |

```ts
export function step54(text: string): number {
  const lines = text.split("\n");
  return lines.filter((l) => l.startsWith("#")).length + 54;
}
```

> Note 54: a quoted remark that spans
> two lines of the source.

1. First, check the result of step 54.
2. Then write it down.

---

## Section 55: the parser work

This section describes step 55 of the plan. It keeps the **file on disk** as the source of truth,
and reads it again when it changes; see [the overview](#overview) and `module_55.ts`.

- Read the file and split it into blocks
- Keep each block's source lines
  - nested: map a selection back to its lines
  - nested: re-render only what changed
- Measure step 55 on a large file

| Step | Owner | Estimate |
|------|-------|---------:|
| 55.1 | agent | 7 h |
| 55.2 | reviewer | 2 h |

```ts
export function step55(text: string): number {
  const lines = text.split("\n");
  return lines.filter((l) => l.startsWith("#")).length + 55;
}
```

> Note 55: a quoted remark that spans
> two lines of the source.

1. First, check the result of step 55.
2. Then write it down.

---

## Section 56: the store work

This section describes step 56 of the plan. It keeps the **file on disk** as the source of truth,
and reads it again when it changes; see [the overview](#overview) and `module_56.ts`.

- Read the file and split it into blocks
- Keep each block's source lines
  - nested: map a selection back to its lines
  - nested: re-render only what changed
- Measure step 56 on a large file

| Step | Owner | Estimate |
|------|-------|---------:|
| 56.1 | agent | 1 h |
| 56.2 | reviewer | 3 h |

```ts
export function step56(text: string): number {
  const lines = text.split("\n");
  return lines.filter((l) => l.startsWith("#")).length + 56;
}
```

> Note 56: a quoted remark that spans
> two lines of the source.

1. First, check the result of step 56.
2. Then write it down.

---

## Section 57: the view work

This section describes step 57 of the plan. It keeps the **file on disk** as the source of truth,
and reads it again when it changes; see [the overview](#overview) and `module_57.ts`.

- Read the file and split it into blocks
- Keep each block's source lines
  - nested: map a selection back to its lines
  - nested: re-render only what changed
- Measure step 57 on a large file

| Step | Owner | Estimate |
|------|-------|---------:|
| 57.1 | agent | 2 h |
| 57.2 | reviewer | 1 h |

```ts
export function step57(text: string): number {
  const lines = text.split("\n");
  return lines.filter((l) => l.startsWith("#")).length + 57;
}
```

> Note 57: a quoted remark that spans
> two lines of the source.

1. First, check the result of step 57.
2. Then write it down.

---

## Section 58: the sync work

This section describes step 58 of the plan. It keeps the **file on disk** as the source of truth,
and reads it again when it changes; see [the overview](#overview) and `module_58.ts`.

- Read the file and split it into blocks
- Keep each block's source lines
  - nested: map a selection back to its lines
  - nested: re-render only what changed
- Measure step 58 on a large file

| Step | Owner | Estimate |
|------|-------|---------:|
| 58.1 | agent | 3 h |
| 58.2 | reviewer | 2 h |

```ts
export function step58(text: string): number {
  const lines = text.split("\n");
  return lines.filter((l) => l.startsWith("#")).length + 58;
}
```

> Note 58: a quoted remark that spans
> two lines of the source.

1. First, check the result of step 58.
2. Then write it down.

---

## Section 59: the export work

This section describes step 59 of the plan. It keeps the **file on disk** as the source of truth,
and reads it again when it changes; see [the overview](#overview) and `module_59.ts`.

- Read the file and split it into blocks
- Keep each block's source lines
  - nested: map a selection back to its lines
  - nested: re-render only what changed
- Measure step 59 on a large file

| Step | Owner | Estimate |
|------|-------|---------:|
| 59.1 | agent | 4 h |
| 59.2 | reviewer | 3 h |

```ts
export function step59(text: string): number {
  const lines = text.split("\n");
  return lines.filter((l) => l.startsWith("#")).length + 59;
}
```

> Note 59: a quoted remark that spans
> two lines of the source.

1. First, check the result of step 59.
2. Then write it down.

---

## Section 60: the parser work

This section describes step 60 of the plan. It keeps the **file on disk** as the source of truth,
and reads it again when it changes; see [the overview](#overview) and `module_60.ts`.

- Read the file and split it into blocks
- Keep each block's source lines
  - nested: map a selection back to its lines
  - nested: re-render only what changed
- Measure step 60 on a large file

| Step | Owner | Estimate |
|------|-------|---------:|
| 60.1 | agent | 5 h |
| 60.2 | reviewer | 1 h |

```ts
export function step60(text: string): number {
  const lines = text.split("\n");
  return lines.filter((l) => l.startsWith("#")).length + 60;
}
```

> Note 60: a quoted remark that spans
> two lines of the source.

1. First, check the result of step 60.
2. Then write it down.

---

## Section 61: the store work

This section describes step 61 of the plan. It keeps the **file on disk** as the source of truth,
and reads it again when it changes; see [the overview](#overview) and `module_61.ts`.

- Read the file and split it into blocks
- Keep each block's source lines
  - nested: map a selection back to its lines
  - nested: re-render only what changed
- Measure step 61 on a large file

| Step | Owner | Estimate |
|------|-------|---------:|
| 61.1 | agent | 6 h |
| 61.2 | reviewer | 2 h |

```ts
export function step61(text: string): number {
  const lines = text.split("\n");
  return lines.filter((l) => l.startsWith("#")).length + 61;
}
```

> Note 61: a quoted remark that spans
> two lines of the source.

1. First, check the result of step 61.
2. Then write it down.

---

## Section 62: the view work

This section describes step 62 of the plan. It keeps the **file on disk** as the source of truth,
and reads it again when it changes; see [the overview](#overview) and `module_62.ts`.

- Read the file and split it into blocks
- Keep each block's source lines
  - nested: map a selection back to its lines
  - nested: re-render only what changed
- Measure step 62 on a large file

| Step | Owner | Estimate |
|------|-------|---------:|
| 62.1 | agent | 7 h |
| 62.2 | reviewer | 3 h |

```ts
export function step62(text: string): number {
  const lines = text.split("\n");
  return lines.filter((l) => l.startsWith("#")).length + 62;
}
```

> Note 62: a quoted remark that spans
> two lines of the source.

1. First, check the result of step 62.
2. Then write it down.

---

## Section 63: the sync work

This section describes step 63 of the plan. It keeps the **file on disk** as the source of truth,
and reads it again when it changes; see [the overview](#overview) and `module_63.ts`.

- Read the file and split it into blocks
- Keep each block's source lines
  - nested: map a selection back to its lines
  - nested: re-render only what changed
- Measure step 63 on a large file

| Step | Owner | Estimate |
|------|-------|---------:|
| 63.1 | agent | 1 h |
| 63.2 | reviewer | 1 h |

```ts
export function step63(text: string): number {
  const lines = text.split("\n");
  return lines.filter((l) => l.startsWith("#")).length + 63;
}
```

> Note 63: a quoted remark that spans
> two lines of the source.

1. First, check the result of step 63.
2. Then write it down.

---

## Section 64: the export work

This section describes step 64 of the plan. It keeps the **file on disk** as the source of truth,
and reads it again when it changes; see [the overview](#overview) and `module_64.ts`.

- Read the file and split it into blocks
- Keep each block's source lines
  - nested: map a selection back to its lines
  - nested: re-render only what changed
- Measure step 64 on a large file

| Step | Owner | Estimate |
|------|-------|---------:|
| 64.1 | agent | 2 h |
| 64.2 | reviewer | 2 h |

```ts
export function step64(text: string): number {
  const lines = text.split("\n");
  return lines.filter((l) => l.startsWith("#")).length + 64;
}
```

> Note 64: a quoted remark that spans
> two lines of the source.

1. First, check the result of step 64.
2. Then write it down.

---

## Section 65: the parser work

This section describes step 65 of the plan. It keeps the **file on disk** as the source of truth,
and reads it again when it changes; see [the overview](#overview) and `module_65.ts`.

- Read the file and split it into blocks
- Keep each block's source lines
  - nested: map a selection back to its lines
  - nested: re-render only what changed
- Measure step 65 on a large file

| Step | Owner | Estimate |
|------|-------|---------:|
| 65.1 | agent | 3 h |
| 65.2 | reviewer | 3 h |

```ts
export function step65(text: string): number {
  const lines = text.split("\n");
  return lines.filter((l) => l.startsWith("#")).length + 65;
}
```

> Note 65: a quoted remark that spans
> two lines of the source.

1. First, check the result of step 65.
2. Then write it down.

---

## Section 66: the store work

This section describes step 66 of the plan. It keeps the **file on disk** as the source of truth,
and reads it again when it changes; see [the overview](#overview) and `module_66.ts`.

- Read the file and split it into blocks
- Keep each block's source lines
  - nested: map a selection back to its lines
  - nested: re-render only what changed
- Measure step 66 on a large file

| Step | Owner | Estimate |
|------|-------|---------:|
| 66.1 | agent | 4 h |
| 66.2 | reviewer | 1 h |

```ts
export function step66(text: string): number {
  const lines = text.split("\n");
  return lines.filter((l) => l.startsWith("#")).length + 66;
}
```

> Note 66: a quoted remark that spans
> two lines of the source.

1. First, check the result of step 66.
2. Then write it down.

---

## Section 67: the view work

This section describes step 67 of the plan. It keeps the **file on disk** as the source of truth,
and reads it again when it changes; see [the overview](#overview) and `module_67.ts`.

- Read the file and split it into blocks
- Keep each block's source lines
  - nested: map a selection back to its lines
  - nested: re-render only what changed
- Measure step 67 on a large file

| Step | Owner | Estimate |
|------|-------|---------:|
| 67.1 | agent | 5 h |
| 67.2 | reviewer | 2 h |

```ts
export function step67(text: string): number {
  const lines = text.split("\n");
  return lines.filter((l) => l.startsWith("#")).length + 67;
}
```

> Note 67: a quoted remark that spans
> two lines of the source.

1. First, check the result of step 67.
2. Then write it down.

---

## Section 68: the sync work

This section describes step 68 of the plan. It keeps the **file on disk** as the source of truth,
and reads it again when it changes; see [the overview](#overview) and `module_68.ts`.

- Read the file and split it into blocks
- Keep each block's source lines
  - nested: map a selection back to its lines
  - nested: re-render only what changed
- Measure step 68 on a large file

| Step | Owner | Estimate |
|------|-------|---------:|
| 68.1 | agent | 6 h |
| 68.2 | reviewer | 3 h |

```ts
export function step68(text: string): number {
  const lines = text.split("\n");
  return lines.filter((l) => l.startsWith("#")).length + 68;
}
```

> Note 68: a quoted remark that spans
> two lines of the source.

1. First, check the result of step 68.
2. Then write it down.

---

## Section 69: the export work

This section describes step 69 of the plan. It keeps the **file on disk** as the source of truth,
and reads it again when it changes; see [the overview](#overview) and `module_69.ts`.

- Read the file and split it into blocks
- Keep each block's source lines
  - nested: map a selection back to its lines
  - nested: re-render only what changed
- Measure step 69 on a large file

| Step | Owner | Estimate |
|------|-------|---------:|
| 69.1 | agent | 7 h |
| 69.2 | reviewer | 1 h |

```ts
export function step69(text: string): number {
  const lines = text.split("\n");
  return lines.filter((l) => l.startsWith("#")).length + 69;
}
```

> Note 69: a quoted remark that spans
> two lines of the source.

1. First, check the result of step 69.
2. Then write it down.

---

## Section 70: the parser work

This section describes step 70 of the plan. It keeps the **file on disk** as the source of truth,
and reads it again when it changes; see [the overview](#overview) and `module_70.ts`.

- Read the file and split it into blocks
- Keep each block's source lines
  - nested: map a selection back to its lines
  - nested: re-render only what changed
- Measure step 70 on a large file

| Step | Owner | Estimate |
|------|-------|---------:|
| 70.1 | agent | 1 h |
| 70.2 | reviewer | 2 h |

```ts
export function step70(text: string): number {
  const lines = text.split("\n");
  return lines.filter((l) => l.startsWith("#")).length + 70;
}
```

> Note 70: a quoted remark that spans
> two lines of the source.

1. First, check the result of step 70.
2. Then write it down.

---

## Section 71: the store work

This section describes step 71 of the plan. It keeps the **file on disk** as the source of truth,
and reads it again when it changes; see [the overview](#overview) and `module_71.ts`.

- Read the file and split it into blocks
- Keep each block's source lines
  - nested: map a selection back to its lines
  - nested: re-render only what changed
- Measure step 71 on a large file

| Step | Owner | Estimate |
|------|-------|---------:|
| 71.1 | agent | 2 h |
| 71.2 | reviewer | 3 h |

```ts
export function step71(text: string): number {
  const lines = text.split("\n");
  return lines.filter((l) => l.startsWith("#")).length + 71;
}
```

> Note 71: a quoted remark that spans
> two lines of the source.

1. First, check the result of step 71.
2. Then write it down.

---

## Section 72: the view work

This section describes step 72 of the plan. It keeps the **file on disk** as the source of truth,
and reads it again when it changes; see [the overview](#overview) and `module_72.ts`.

- Read the file and split it into blocks
- Keep each block's source lines
  - nested: map a selection back to its lines
  - nested: re-render only what changed
- Measure step 72 on a large file

| Step | Owner | Estimate |
|------|-------|---------:|
| 72.1 | agent | 3 h |
| 72.2 | reviewer | 1 h |

```ts
export function step72(text: string): number {
  const lines = text.split("\n");
  return lines.filter((l) => l.startsWith("#")).length + 72;
}
```

> Note 72: a quoted remark that spans
> two lines of the source.

1. First, check the result of step 72.
2. Then write it down.

---

## Section 73: the sync work

This section describes step 73 of the plan. It keeps the **file on disk** as the source of truth,
and reads it again when it changes; see [the overview](#overview) and `module_73.ts`.

- Read the file and split it into blocks
- Keep each block's source lines
  - nested: map a selection back to its lines
  - nested: re-render only what changed
- Measure step 73 on a large file

| Step | Owner | Estimate |
|------|-------|---------:|
| 73.1 | agent | 4 h |
| 73.2 | reviewer | 2 h |

```ts
export function step73(text: string): number {
  const lines = text.split("\n");
  return lines.filter((l) => l.startsWith("#")).length + 73;
}
```

> Note 73: a quoted remark that spans
> two lines of the source.

1. First, check the result of step 73.
2. Then write it down.

---

## Section 74: the export work

This section describes step 74 of the plan. It keeps the **file on disk** as the source of truth,
and reads it again when it changes; see [the overview](#overview) and `module_74.ts`.

- Read the file and split it into blocks
- Keep each block's source lines
  - nested: map a selection back to its lines
  - nested: re-render only what changed
- Measure step 74 on a large file

| Step | Owner | Estimate |
|------|-------|---------:|
| 74.1 | agent | 5 h |
| 74.2 | reviewer | 3 h |

```ts
export function step74(text: string): number {
  const lines = text.split("\n");
  return lines.filter((l) => l.startsWith("#")).length + 74;
}
```

> Note 74: a quoted remark that spans
> two lines of the source.

1. First, check the result of step 74.
2. Then write it down.

---

## Section 75: the parser work

This section describes step 75 of the plan. It keeps the **file on disk** as the source of truth,
and reads it again when it changes; see [the overview](#overview) and `module_75.ts`.

- Read the file and split it into blocks
- Keep each block's source lines
  - nested: map a selection back to its lines
  - nested: re-render only what changed
- Measure step 75 on a large file

| Step | Owner | Estimate |
|------|-------|---------:|
| 75.1 | agent | 6 h |
| 75.2 | reviewer | 1 h |

```ts
export function step75(text: string): number {
  const lines = text.split("\n");
  return lines.filter((l) => l.startsWith("#")).length + 75;
}
```

> Note 75: a quoted remark that spans
> two lines of the source.

1. First, check the result of step 75.
2. Then write it down.

---

## Section 76: the store work

This section describes step 76 of the plan. It keeps the **file on disk** as the source of truth,
and reads it again when it changes; see [the overview](#overview) and `module_76.ts`.

- Read the file and split it into blocks
- Keep each block's source lines
  - nested: map a selection back to its lines
  - nested: re-render only what changed
- Measure step 76 on a large file

| Step | Owner | Estimate |
|------|-------|---------:|
| 76.1 | agent | 7 h |
| 76.2 | reviewer | 2 h |

```ts
export function step76(text: string): number {
  const lines = text.split("\n");
  return lines.filter((l) => l.startsWith("#")).length + 76;
}
```

> Note 76: a quoted remark that spans
> two lines of the source.

1. First, check the result of step 76.
2. Then write it down.

---

## Section 77: the view work

This section describes step 77 of the plan. It keeps the **file on disk** as the source of truth,
and reads it again when it changes; see [the overview](#overview) and `module_77.ts`.

- Read the file and split it into blocks
- Keep each block's source lines
  - nested: map a selection back to its lines
  - nested: re-render only what changed
- Measure step 77 on a large file

| Step | Owner | Estimate |
|------|-------|---------:|
| 77.1 | agent | 1 h |
| 77.2 | reviewer | 3 h |

```ts
export function step77(text: string): number {
  const lines = text.split("\n");
  return lines.filter((l) => l.startsWith("#")).length + 77;
}
```

> Note 77: a quoted remark that spans
> two lines of the source.

1. First, check the result of step 77.
2. Then write it down.

---

## Section 78: the sync work

This section describes step 78 of the plan. It keeps the **file on disk** as the source of truth,
and reads it again when it changes; see [the overview](#overview) and `module_78.ts`.

- Read the file and split it into blocks
- Keep each block's source lines
  - nested: map a selection back to its lines
  - nested: re-render only what changed
- Measure step 78 on a large file

| Step | Owner | Estimate |
|------|-------|---------:|
| 78.1 | agent | 2 h |
| 78.2 | reviewer | 1 h |

```ts
export function step78(text: string): number {
  const lines = text.split("\n");
  return lines.filter((l) => l.startsWith("#")).length + 78;
}
```

> Note 78: a quoted remark that spans
> two lines of the source.

1. First, check the result of step 78.
2. Then write it down.

---

## Section 79: the export work

This section describes step 79 of the plan. It keeps the **file on disk** as the source of truth,
and reads it again when it changes; see [the overview](#overview) and `module_79.ts`.

- Read the file and split it into blocks
- Keep each block's source lines
  - nested: map a selection back to its lines
  - nested: re-render only what changed
- Measure step 79 on a large file

| Step | Owner | Estimate |
|------|-------|---------:|
| 79.1 | agent | 3 h |
| 79.2 | reviewer | 2 h |

```ts
export function step79(text: string): number {
  const lines = text.split("\n");
  return lines.filter((l) => l.startsWith("#")).length + 79;
}
```

> Note 79: a quoted remark that spans
> two lines of the source.

1. First, check the result of step 79.
2. Then write it down.

---

## Section 80: the parser work

This section describes step 80 of the plan. It keeps the **file on disk** as the source of truth,
and reads it again when it changes; see [the overview](#overview) and `module_80.ts`.

- Read the file and split it into blocks
- Keep each block's source lines
  - nested: map a selection back to its lines
  - nested: re-render only what changed
- Measure step 80 on a large file

| Step | Owner | Estimate |
|------|-------|---------:|
| 80.1 | agent | 4 h |
| 80.2 | reviewer | 3 h |

```ts
export function step80(text: string): number {
  const lines = text.split("\n");
  return lines.filter((l) => l.startsWith("#")).length + 80;
}
```

> Note 80: a quoted remark that spans
> two lines of the source.

1. First, check the result of step 80.
2. Then write it down.

---

## Section 81: the store work

This section describes step 81 of the plan. It keeps the **file on disk** as the source of truth,
and reads it again when it changes; see [the overview](#overview) and `module_81.ts`.

- Read the file and split it into blocks
- Keep each block's source lines
  - nested: map a selection back to its lines
  - nested: re-render only what changed
- Measure step 81 on a large file

| Step | Owner | Estimate |
|------|-------|---------:|
| 81.1 | agent | 5 h |
| 81.2 | reviewer | 1 h |

```ts
export function step81(text: string): number {
  const lines = text.split("\n");
  return lines.filter((l) => l.startsWith("#")).length + 81;
}
```

> Note 81: a quoted remark that spans
> two lines of the source.

1. First, check the result of step 81.
2. Then write it down.

---

## Section 82: the view work

This section describes step 82 of the plan. It keeps the **file on disk** as the source of truth,
and reads it again when it changes; see [the overview](#overview) and `module_82.ts`.

- Read the file and split it into blocks
- Keep each block's source lines
  - nested: map a selection back to its lines
  - nested: re-render only what changed
- Measure step 82 on a large file

| Step | Owner | Estimate |
|------|-------|---------:|
| 82.1 | agent | 6 h |
| 82.2 | reviewer | 2 h |

```ts
export function step82(text: string): number {
  const lines = text.split("\n");
  return lines.filter((l) => l.startsWith("#")).length + 82;
}
```

> Note 82: a quoted remark that spans
> two lines of the source.

1. First, check the result of step 82.
2. Then write it down.

---

## Section 83: the sync work

This section describes step 83 of the plan. It keeps the **file on disk** as the source of truth,
and reads it again when it changes; see [the overview](#overview) and `module_83.ts`.

- Read the file and split it into blocks
- Keep each block's source lines
  - nested: map a selection back to its lines
  - nested: re-render only what changed
- Measure step 83 on a large file

| Step | Owner | Estimate |
|------|-------|---------:|
| 83.1 | agent | 7 h |
| 83.2 | reviewer | 3 h |

```ts
export function step83(text: string): number {
  const lines = text.split("\n");
  return lines.filter((l) => l.startsWith("#")).length + 83;
}
```

> Note 83: a quoted remark that spans
> two lines of the source.

1. First, check the result of step 83.
2. Then write it down.

---

## Section 84: the export work

This section describes step 84 of the plan. It keeps the **file on disk** as the source of truth,
and reads it again when it changes; see [the overview](#overview) and `module_84.ts`.

- Read the file and split it into blocks
- Keep each block's source lines
  - nested: map a selection back to its lines
  - nested: re-render only what changed
- Measure step 84 on a large file

| Step | Owner | Estimate |
|------|-------|---------:|
| 84.1 | agent | 1 h |
| 84.2 | reviewer | 1 h |

```ts
export function step84(text: string): number {
  const lines = text.split("\n");
  return lines.filter((l) => l.startsWith("#")).length + 84;
}
```

> Note 84: a quoted remark that spans
> two lines of the source.

1. First, check the result of step 84.
2. Then write it down.

---

## Section 85: the parser work

This section describes step 85 of the plan. It keeps the **file on disk** as the source of truth,
and reads it again when it changes; see [the overview](#overview) and `module_85.ts`.

- Read the file and split it into blocks
- Keep each block's source lines
  - nested: map a selection back to its lines
  - nested: re-render only what changed
- Measure step 85 on a large file

| Step | Owner | Estimate |
|------|-------|---------:|
| 85.1 | agent | 2 h |
| 85.2 | reviewer | 2 h |

```ts
export function step85(text: string): number {
  const lines = text.split("\n");
  return lines.filter((l) => l.startsWith("#")).length + 85;
}
```

> Note 85: a quoted remark that spans
> two lines of the source.

1. First, check the result of step 85.
2. Then write it down.

---

## Section 86: the store work

This section describes step 86 of the plan. It keeps the **file on disk** as the source of truth,
and reads it again when it changes; see [the overview](#overview) and `module_86.ts`.

- Read the file and split it into blocks
- Keep each block's source lines
  - nested: map a selection back to its lines
  - nested: re-render only what changed
- Measure step 86 on a large file

| Step | Owner | Estimate |
|------|-------|---------:|
| 86.1 | agent | 3 h |
| 86.2 | reviewer | 3 h |

```ts
export function step86(text: string): number {
  const lines = text.split("\n");
  return lines.filter((l) => l.startsWith("#")).length + 86;
}
```

> Note 86: a quoted remark that spans
> two lines of the source.

1. First, check the result of step 86.
2. Then write it down.

---

## Section 87: the view work

This section describes step 87 of the plan. It keeps the **file on disk** as the source of truth,
and reads it again when it changes; see [the overview](#overview) and `module_87.ts`.

- Read the file and split it into blocks
- Keep each block's source lines
  - nested: map a selection back to its lines
  - nested: re-render only what changed
- Measure step 87 on a large file

| Step | Owner | Estimate |
|------|-------|---------:|
| 87.1 | agent | 4 h |
| 87.2 | reviewer | 1 h |

```ts
export function step87(text: string): number {
  const lines = text.split("\n");
  return lines.filter((l) => l.startsWith("#")).length + 87;
}
```

> Note 87: a quoted remark that spans
> two lines of the source.

1. First, check the result of step 87.
2. Then write it down.

---

## Section 88: the sync work

This section describes step 88 of the plan. It keeps the **file on disk** as the source of truth,
and reads it again when it changes; see [the overview](#overview) and `module_88.ts`.

- Read the file and split it into blocks
- Keep each block's source lines
  - nested: map a selection back to its lines
  - nested: re-render only what changed
- Measure step 88 on a large file

| Step | Owner | Estimate |
|------|-------|---------:|
| 88.1 | agent | 5 h |
| 88.2 | reviewer | 2 h |

```ts
export function step88(text: string): number {
  const lines = text.split("\n");
  return lines.filter((l) => l.startsWith("#")).length + 88;
}
```

> Note 88: a quoted remark that spans
> two lines of the source.

1. First, check the result of step 88.
2. Then write it down.

---

## Section 89: the export work

This section describes step 89 of the plan. It keeps the **file on disk** as the source of truth,
and reads it again when it changes; see [the overview](#overview) and `module_89.ts`.

- Read the file and split it into blocks
- Keep each block's source lines
  - nested: map a selection back to its lines
  - nested: re-render only what changed
- Measure step 89 on a large file

| Step | Owner | Estimate |
|------|-------|---------:|
| 89.1 | agent | 6 h |
| 89.2 | reviewer | 3 h |

```ts
export function step89(text: string): number {
  const lines = text.split("\n");
  return lines.filter((l) => l.startsWith("#")).length + 89;
}
```

> Note 89: a quoted remark that spans
> two lines of the source.

1. First, check the result of step 89.
2. Then write it down.

---

## Section 90: the parser work

This section describes step 90 of the plan. It keeps the **file on disk** as the source of truth,
and reads it again when it changes; see [the overview](#overview) and `module_90.ts`.

- Read the file and split it into blocks
- Keep each block's source lines
  - nested: map a selection back to its lines
  - nested: re-render only what changed
- Measure step 90 on a large file

| Step | Owner | Estimate |
|------|-------|---------:|
| 90.1 | agent | 7 h |
| 90.2 | reviewer | 1 h |

```ts
export function step90(text: string): number {
  const lines = text.split("\n");
  return lines.filter((l) => l.startsWith("#")).length + 90;
}
```

> Note 90: a quoted remark that spans
> two lines of the source.

1. First, check the result of step 90.
2. Then write it down.

---

## Section 91: the store work

This section describes step 91 of the plan. It keeps the **file on disk** as the source of truth,
and reads it again when it changes; see [the overview](#overview) and `module_91.ts`.

- Read the file and split it into blocks
- Keep each block's source lines
  - nested: map a selection back to its lines
  - nested: re-render only what changed
- Measure step 91 on a large file

| Step | Owner | Estimate |
|------|-------|---------:|
| 91.1 | agent | 1 h |
| 91.2 | reviewer | 2 h |

```ts
export function step91(text: string): number {
  const lines = text.split("\n");
  return lines.filter((l) => l.startsWith("#")).length + 91;
}
```

> Note 91: a quoted remark that spans
> two lines of the source.

1. First, check the result of step 91.
2. Then write it down.

---

## Section 92: the view work

This section describes step 92 of the plan. It keeps the **file on disk** as the source of truth,
and reads it again when it changes; see [the overview](#overview) and `module_92.ts`.

- Read the file and split it into blocks
- Keep each block's source lines
  - nested: map a selection back to its lines
  - nested: re-render only what changed
- Measure step 92 on a large file

| Step | Owner | Estimate |
|------|-------|---------:|
| 92.1 | agent | 2 h |
| 92.2 | reviewer | 3 h |

```ts
export function step92(text: string): number {
  const lines = text.split("\n");
  return lines.filter((l) => l.startsWith("#")).length + 92;
}
```

> Note 92: a quoted remark that spans
> two lines of the source.

1. First, check the result of step 92.
2. Then write it down.

---

## Section 93: the sync work

This section describes step 93 of the plan. It keeps the **file on disk** as the source of truth,
and reads it again when it changes; see [the overview](#overview) and `module_93.ts`.

- Read the file and split it into blocks
- Keep each block's source lines
  - nested: map a selection back to its lines
  - nested: re-render only what changed
- Measure step 93 on a large file

| Step | Owner | Estimate |
|------|-------|---------:|
| 93.1 | agent | 3 h |
| 93.2 | reviewer | 1 h |

```ts
export function step93(text: string): number {
  const lines = text.split("\n");
  return lines.filter((l) => l.startsWith("#")).length + 93;
}
```

> Note 93: a quoted remark that spans
> two lines of the source.

1. First, check the result of step 93.
2. Then write it down.

---

## Section 94: the export work

This section describes step 94 of the plan. It keeps the **file on disk** as the source of truth,
and reads it again when it changes; see [the overview](#overview) and `module_94.ts`.

- Read the file and split it into blocks
- Keep each block's source lines
  - nested: map a selection back to its lines
  - nested: re-render only what changed
- Measure step 94 on a large file

| Step | Owner | Estimate |
|------|-------|---------:|
| 94.1 | agent | 4 h |
| 94.2 | reviewer | 2 h |

```ts
export function step94(text: string): number {
  const lines = text.split("\n");
  return lines.filter((l) => l.startsWith("#")).length + 94;
}
```

> Note 94: a quoted remark that spans
> two lines of the source.

1. First, check the result of step 94.
2. Then write it down.

---

## Section 95: the parser work

This section describes step 95 of the plan. It keeps the **file on disk** as the source of truth,
and reads it again when it changes; see [the overview](#overview) and `module_95.ts`.

- Read the file and split it into blocks
- Keep each block's source lines
  - nested: map a selection back to its lines
  - nested: re-render only what changed
- Measure step 95 on a large file

| Step | Owner | Estimate |
|------|-------|---------:|
| 95.1 | agent | 5 h |
| 95.2 | reviewer | 3 h |

```ts
export function step95(text: string): number {
  const lines = text.split("\n");
  return lines.filter((l) => l.startsWith("#")).length + 95;
}
```

> Note 95: a quoted remark that spans
> two lines of the source.

1. First, check the result of step 95.
2. Then write it down.

---

## Section 96: the store work

This section describes step 96 of the plan. It keeps the **file on disk** as the source of truth,
and reads it again when it changes; see [the overview](#overview) and `module_96.ts`.

- Read the file and split it into blocks
- Keep each block's source lines
  - nested: map a selection back to its lines
  - nested: re-render only what changed
- Measure step 96 on a large file

| Step | Owner | Estimate |
|------|-------|---------:|
| 96.1 | agent | 6 h |
| 96.2 | reviewer | 1 h |

```ts
export function step96(text: string): number {
  const lines = text.split("\n");
  return lines.filter((l) => l.startsWith("#")).length + 96;
}
```

> Note 96: a quoted remark that spans
> two lines of the source.

1. First, check the result of step 96.
2. Then write it down.

---

## Section 97: the view work

This section describes step 97 of the plan. It keeps the **file on disk** as the source of truth,
and reads it again when it changes; see [the overview](#overview) and `module_97.ts`.

- Read the file and split it into blocks
- Keep each block's source lines
  - nested: map a selection back to its lines
  - nested: re-render only what changed
- Measure step 97 on a large file

| Step | Owner | Estimate |
|------|-------|---------:|
| 97.1 | agent | 7 h |
| 97.2 | reviewer | 2 h |

```ts
export function step97(text: string): number {
  const lines = text.split("\n");
  return lines.filter((l) => l.startsWith("#")).length + 97;
}
```

> Note 97: a quoted remark that spans
> two lines of the source.

1. First, check the result of step 97.
2. Then write it down.

---

## Section 98: the sync work

This section describes step 98 of the plan. It keeps the **file on disk** as the source of truth,
and reads it again when it changes; see [the overview](#overview) and `module_98.ts`.

- Read the file and split it into blocks
- Keep each block's source lines
  - nested: map a selection back to its lines
  - nested: re-render only what changed
- Measure step 98 on a large file

| Step | Owner | Estimate |
|------|-------|---------:|
| 98.1 | agent | 1 h |
| 98.2 | reviewer | 3 h |

```ts
export function step98(text: string): number {
  const lines = text.split("\n");
  return lines.filter((l) => l.startsWith("#")).length + 98;
}
```

> Note 98: a quoted remark that spans
> two lines of the source.

1. First, check the result of step 98.
2. Then write it down.

---

## Section 99: the export work

This section describes step 99 of the plan. It keeps the **file on disk** as the source of truth,
and reads it again when it changes; see [the overview](#overview) and `module_99.ts`.

- Read the file and split it into blocks
- Keep each block's source lines
  - nested: map a selection back to its lines
  - nested: re-render only what changed
- Measure step 99 on a large file

| Step | Owner | Estimate |
|------|-------|---------:|
| 99.1 | agent | 2 h |
| 99.2 | reviewer | 1 h |

```ts
export function step99(text: string): number {
  const lines = text.split("\n");
  return lines.filter((l) => l.startsWith("#")).length + 99;
}
```

> Note 99: a quoted remark that spans
> two lines of the source.

1. First, check the result of step 99.
2. Then write it down.

---

## Section 100: the parser work

This section describes step 100 of the plan. It keeps the **file on disk** as the source of truth,
and reads it again when it changes; see [the overview](#overview) and `module_100.ts`.

- Read the file and split it into blocks
- Keep each block's source lines
  - nested: map a selection back to its lines
  - nested: re-render only what changed
- Measure step 100 on a large file

| Step | Owner | Estimate |
|------|-------|---------:|
| 100.1 | agent | 3 h |
| 100.2 | reviewer | 2 h |

```ts
export function step100(text: string): number {
  const lines = text.split("\n");
  return lines.filter((l) => l.startsWith("#")).length + 100;
}
```

> Note 100: a quoted remark that spans
> two lines of the source.

1. First, check the result of step 100.
2. Then write it down.

---

## Section 101: the store work

This section describes step 101 of the plan. It keeps the **file on disk** as the source of truth,
and reads it again when it changes; see [the overview](#overview) and `module_101.ts`.

- Read the file and split it into blocks
- Keep each block's source lines
  - nested: map a selection back to its lines
  - nested: re-render only what changed
- Measure step 101 on a large file

| Step | Owner | Estimate |
|------|-------|---------:|
| 101.1 | agent | 4 h |
| 101.2 | reviewer | 3 h |

```ts
export function step101(text: string): number {
  const lines = text.split("\n");
  return lines.filter((l) => l.startsWith("#")).length + 101;
}
```

> Note 101: a quoted remark that spans
> two lines of the source.

1. First, check the result of step 101.
2. Then write it down.

---

## Section 102: the view work

This section describes step 102 of the plan. It keeps the **file on disk** as the source of truth,
and reads it again when it changes; see [the overview](#overview) and `module_102.ts`.

- Read the file and split it into blocks
- Keep each block's source lines
  - nested: map a selection back to its lines
  - nested: re-render only what changed
- Measure step 102 on a large file

| Step | Owner | Estimate |
|------|-------|---------:|
| 102.1 | agent | 5 h |
| 102.2 | reviewer | 1 h |

```ts
export function step102(text: string): number {
  const lines = text.split("\n");
  return lines.filter((l) => l.startsWith("#")).length + 102;
}
```

> Note 102: a quoted remark that spans
> two lines of the source.

1. First, check the result of step 102.
2. Then write it down.

---

## Section 103: the sync work

This section describes step 103 of the plan. It keeps the **file on disk** as the source of truth,
and reads it again when it changes; see [the overview](#overview) and `module_103.ts`.

- Read the file and split it into blocks
- Keep each block's source lines
  - nested: map a selection back to its lines
  - nested: re-render only what changed
- Measure step 103 on a large file

| Step | Owner | Estimate |
|------|-------|---------:|
| 103.1 | agent | 6 h |
| 103.2 | reviewer | 2 h |

```ts
export function step103(text: string): number {
  const lines = text.split("\n");
  return lines.filter((l) => l.startsWith("#")).length + 103;
}
```

> Note 103: a quoted remark that spans
> two lines of the source.

1. First, check the result of step 103.
2. Then write it down.

---

## Section 104: the export work

This section describes step 104 of the plan. It keeps the **file on disk** as the source of truth,
and reads it again when it changes; see [the overview](#overview) and `module_104.ts`.

- Read the file and split it into blocks
- Keep each block's source lines
  - nested: map a selection back to its lines
  - nested: re-render only what changed
- Measure step 104 on a large file

| Step | Owner | Estimate |
|------|-------|---------:|
| 104.1 | agent | 7 h |
| 104.2 | reviewer | 3 h |

```ts
export function step104(text: string): number {
  const lines = text.split("\n");
  return lines.filter((l) => l.startsWith("#")).length + 104;
}
```

> Note 104: a quoted remark that spans
> two lines of the source.

1. First, check the result of step 104.
2. Then write it down.

---

## Section 105: the parser work

This section describes step 105 of the plan. It keeps the **file on disk** as the source of truth,
and reads it again when it changes; see [the overview](#overview) and `module_105.ts`.

- Read the file and split it into blocks
- Keep each block's source lines
  - nested: map a selection back to its lines
  - nested: re-render only what changed
- Measure step 105 on a large file

| Step | Owner | Estimate |
|------|-------|---------:|
| 105.1 | agent | 1 h |
| 105.2 | reviewer | 1 h |

```ts
export function step105(text: string): number {
  const lines = text.split("\n");
  return lines.filter((l) => l.startsWith("#")).length + 105;
}
```

> Note 105: a quoted remark that spans
> two lines of the source.

1. First, check the result of step 105.
2. Then write it down.

---

## Section 106: the store work

This section describes step 106 of the plan. It keeps the **file on disk** as the source of truth,
and reads it again when it changes; see [the overview](#overview) and `module_106.ts`.

- Read the file and split it into blocks
- Keep each block's source lines
  - nested: map a selection back to its lines
  - nested: re-render only what changed
- Measure step 106 on a large file

| Step | Owner | Estimate |
|------|-------|---------:|
| 106.1 | agent | 2 h |
| 106.2 | reviewer | 2 h |

```ts
export function step106(text: string): number {
  const lines = text.split("\n");
  return lines.filter((l) => l.startsWith("#")).length + 106;
}
```

> Note 106: a quoted remark that spans
> two lines of the source.

1. First, check the result of step 106.
2. Then write it down.

---

## Section 107: the view work

This section describes step 107 of the plan. It keeps the **file on disk** as the source of truth,
and reads it again when it changes; see [the overview](#overview) and `module_107.ts`.

- Read the file and split it into blocks
- Keep each block's source lines
  - nested: map a selection back to its lines
  - nested: re-render only what changed
- Measure step 107 on a large file

| Step | Owner | Estimate |
|------|-------|---------:|
| 107.1 | agent | 3 h |
| 107.2 | reviewer | 3 h |

```ts
export function step107(text: string): number {
  const lines = text.split("\n");
  return lines.filter((l) => l.startsWith("#")).length + 107;
}
```

> Note 107: a quoted remark that spans
> two lines of the source.

1. First, check the result of step 107.
2. Then write it down.

---

## Section 108: the sync work

This section describes step 108 of the plan. It keeps the **file on disk** as the source of truth,
and reads it again when it changes; see [the overview](#overview) and `module_108.ts`.

- Read the file and split it into blocks
- Keep each block's source lines
  - nested: map a selection back to its lines
  - nested: re-render only what changed
- Measure step 108 on a large file

| Step | Owner | Estimate |
|------|-------|---------:|
| 108.1 | agent | 4 h |
| 108.2 | reviewer | 1 h |

```ts
export function step108(text: string): number {
  const lines = text.split("\n");
  return lines.filter((l) => l.startsWith("#")).length + 108;
}
```

> Note 108: a quoted remark that spans
> two lines of the source.

1. First, check the result of step 108.
2. Then write it down.

---

## Section 109: the export work

This section describes step 109 of the plan. It keeps the **file on disk** as the source of truth,
and reads it again when it changes; see [the overview](#overview) and `module_109.ts`.

- Read the file and split it into blocks
- Keep each block's source lines
  - nested: map a selection back to its lines
  - nested: re-render only what changed
- Measure step 109 on a large file

| Step | Owner | Estimate |
|------|-------|---------:|
| 109.1 | agent | 5 h |
| 109.2 | reviewer | 2 h |

```ts
export function step109(text: string): number {
  const lines = text.split("\n");
  return lines.filter((l) => l.startsWith("#")).length + 109;
}
```

> Note 109: a quoted remark that spans
> two lines of the source.

1. First, check the result of step 109.
2. Then write it down.

---

## Section 110: the parser work

This section describes step 110 of the plan. It keeps the **file on disk** as the source of truth,
and reads it again when it changes; see [the overview](#overview) and `module_110.ts`.

- Read the file and split it into blocks
- Keep each block's source lines
  - nested: map a selection back to its lines
  - nested: re-render only what changed
- Measure step 110 on a large file

| Step | Owner | Estimate |
|------|-------|---------:|
| 110.1 | agent | 6 h |
| 110.2 | reviewer | 3 h |

```ts
export function step110(text: string): number {
  const lines = text.split("\n");
  return lines.filter((l) => l.startsWith("#")).length + 110;
}
```

> Note 110: a quoted remark that spans
> two lines of the source.

1. First, check the result of step 110.
2. Then write it down.

---

## Section 111: the store work

This section describes step 111 of the plan. It keeps the **file on disk** as the source of truth,
and reads it again when it changes; see [the overview](#overview) and `module_111.ts`.

- Read the file and split it into blocks
- Keep each block's source lines
  - nested: map a selection back to its lines
  - nested: re-render only what changed
- Measure step 111 on a large file

| Step | Owner | Estimate |
|------|-------|---------:|
| 111.1 | agent | 7 h |
| 111.2 | reviewer | 1 h |

```ts
export function step111(text: string): number {
  const lines = text.split("\n");
  return lines.filter((l) => l.startsWith("#")).length + 111;
}
```

> Note 111: a quoted remark that spans
> two lines of the source.

1. First, check the result of step 111.
2. Then write it down.

---

## Section 112: the view work

This section describes step 112 of the plan. It keeps the **file on disk** as the source of truth,
and reads it again when it changes; see [the overview](#overview) and `module_112.ts`.

- Read the file and split it into blocks
- Keep each block's source lines
  - nested: map a selection back to its lines
  - nested: re-render only what changed
- Measure step 112 on a large file

| Step | Owner | Estimate |
|------|-------|---------:|
| 112.1 | agent | 1 h |
| 112.2 | reviewer | 2 h |

```ts
export function step112(text: string): number {
  const lines = text.split("\n");
  return lines.filter((l) => l.startsWith("#")).length + 112;
}
```

> Note 112: a quoted remark that spans
> two lines of the source.

1. First, check the result of step 112.
2. Then write it down.

---

## Section 113: the sync work

This section describes step 113 of the plan. It keeps the **file on disk** as the source of truth,
and reads it again when it changes; see [the overview](#overview) and `module_113.ts`.

- Read the file and split it into blocks
- Keep each block's source lines
  - nested: map a selection back to its lines
  - nested: re-render only what changed
- Measure step 113 on a large file

| Step | Owner | Estimate |
|------|-------|---------:|
| 113.1 | agent | 2 h |
| 113.2 | reviewer | 3 h |

```ts
export function step113(text: string): number {
  const lines = text.split("\n");
  return lines.filter((l) => l.startsWith("#")).length + 113;
}
```

> Note 113: a quoted remark that spans
> two lines of the source.

1. First, check the result of step 113.
2. Then write it down.

---

## Section 114: the export work

This section describes step 114 of the plan. It keeps the **file on disk** as the source of truth,
and reads it again when it changes; see [the overview](#overview) and `module_114.ts`.

- Read the file and split it into blocks
- Keep each block's source lines
  - nested: map a selection back to its lines
  - nested: re-render only what changed
- Measure step 114 on a large file

| Step | Owner | Estimate |
|------|-------|---------:|
| 114.1 | agent | 3 h |
| 114.2 | reviewer | 1 h |

```ts
export function step114(text: string): number {
  const lines = text.split("\n");
  return lines.filter((l) => l.startsWith("#")).length + 114;
}
```

> Note 114: a quoted remark that spans
> two lines of the source.

1. First, check the result of step 114.
2. Then write it down.

---

## Section 115: the parser work

This section describes step 115 of the plan. It keeps the **file on disk** as the source of truth,
and reads it again when it changes; see [the overview](#overview) and `module_115.ts`.

- Read the file and split it into blocks
- Keep each block's source lines
  - nested: map a selection back to its lines
  - nested: re-render only what changed
- Measure step 115 on a large file

| Step | Owner | Estimate |
|------|-------|---------:|
| 115.1 | agent | 4 h |
| 115.2 | reviewer | 2 h |

```ts
export function step115(text: string): number {
  const lines = text.split("\n");
  return lines.filter((l) => l.startsWith("#")).length + 115;
}
```

> Note 115: a quoted remark that spans
> two lines of the source.

1. First, check the result of step 115.
2. Then write it down.

---

## Section 116: the store work

This section describes step 116 of the plan. It keeps the **file on disk** as the source of truth,
and reads it again when it changes; see [the overview](#overview) and `module_116.ts`.

- Read the file and split it into blocks
- Keep each block's source lines
  - nested: map a selection back to its lines
  - nested: re-render only what changed
- Measure step 116 on a large file

| Step | Owner | Estimate |
|------|-------|---------:|
| 116.1 | agent | 5 h |
| 116.2 | reviewer | 3 h |

```ts
export function step116(text: string): number {
  const lines = text.split("\n");
  return lines.filter((l) => l.startsWith("#")).length + 116;
}
```

> Note 116: a quoted remark that spans
> two lines of the source.

1. First, check the result of step 116.
2. Then write it down.

---

## Section 117: the view work

This section describes step 117 of the plan. It keeps the **file on disk** as the source of truth,
and reads it again when it changes; see [the overview](#overview) and `module_117.ts`.

- Read the file and split it into blocks
- Keep each block's source lines
  - nested: map a selection back to its lines
  - nested: re-render only what changed
- Measure step 117 on a large file

| Step | Owner | Estimate |
|------|-------|---------:|
| 117.1 | agent | 6 h |
| 117.2 | reviewer | 1 h |

```ts
export function step117(text: string): number {
  const lines = text.split("\n");
  return lines.filter((l) => l.startsWith("#")).length + 117;
}
```

> Note 117: a quoted remark that spans
> two lines of the source.

1. First, check the result of step 117.
2. Then write it down.

---

## Section 118: the sync work

This section describes step 118 of the plan. It keeps the **file on disk** as the source of truth,
and reads it again when it changes; see [the overview](#overview) and `module_118.ts`.

- Read the file and split it into blocks
- Keep each block's source lines
  - nested: map a selection back to its lines
  - nested: re-render only what changed
- Measure step 118 on a large file

| Step | Owner | Estimate |
|------|-------|---------:|
| 118.1 | agent | 7 h |
| 118.2 | reviewer | 2 h |

```ts
export function step118(text: string): number {
  const lines = text.split("\n");
  return lines.filter((l) => l.startsWith("#")).length + 118;
}
```

> Note 118: a quoted remark that spans
> two lines of the source.

1. First, check the result of step 118.
2. Then write it down.

---

## Section 119: the export work

This section describes step 119 of the plan. It keeps the **file on disk** as the source of truth,
and reads it again when it changes; see [the overview](#overview) and `module_119.ts`.

- Read the file and split it into blocks
- Keep each block's source lines
  - nested: map a selection back to its lines
  - nested: re-render only what changed
- Measure step 119 on a large file

| Step | Owner | Estimate |
|------|-------|---------:|
| 119.1 | agent | 1 h |
| 119.2 | reviewer | 3 h |

```ts
export function step119(text: string): number {
  const lines = text.split("\n");
  return lines.filter((l) => l.startsWith("#")).length + 119;
}
```

> Note 119: a quoted remark that spans
> two lines of the source.

1. First, check the result of step 119.
2. Then write it down.

---

## Section 120: the parser work

This section describes step 120 of the plan. It keeps the **file on disk** as the source of truth,
and reads it again when it changes; see [the overview](#overview) and `module_120.ts`.

- Read the file and split it into blocks
- Keep each block's source lines
  - nested: map a selection back to its lines
  - nested: re-render only what changed
- Measure step 120 on a large file

| Step | Owner | Estimate |
|------|-------|---------:|
| 120.1 | agent | 2 h |
| 120.2 | reviewer | 1 h |

```ts
export function step120(text: string): number {
  const lines = text.split("\n");
  return lines.filter((l) => l.startsWith("#")).length + 120;
}
```

> Note 120: a quoted remark that spans
> two lines of the source.

1. First, check the result of step 120.
2. Then write it down.

---

## Section 121: the store work

This section describes step 121 of the plan. It keeps the **file on disk** as the source of truth,
and reads it again when it changes; see [the overview](#overview) and `module_121.ts`.

- Read the file and split it into blocks
- Keep each block's source lines
  - nested: map a selection back to its lines
  - nested: re-render only what changed
- Measure step 121 on a large file

| Step | Owner | Estimate |
|------|-------|---------:|
| 121.1 | agent | 3 h |
| 121.2 | reviewer | 2 h |

```ts
export function step121(text: string): number {
  const lines = text.split("\n");
  return lines.filter((l) => l.startsWith("#")).length + 121;
}
```

> Note 121: a quoted remark that spans
> two lines of the source.

1. First, check the result of step 121.
2. Then write it down.

---

## Section 122: the view work

This section describes step 122 of the plan. It keeps the **file on disk** as the source of truth,
and reads it again when it changes; see [the overview](#overview) and `module_122.ts`.

- Read the file and split it into blocks
- Keep each block's source lines
  - nested: map a selection back to its lines
  - nested: re-render only what changed
- Measure step 122 on a large file

| Step | Owner | Estimate |
|------|-------|---------:|
| 122.1 | agent | 4 h |
| 122.2 | reviewer | 3 h |

```ts
export function step122(text: string): number {
  const lines = text.split("\n");
  return lines.filter((l) => l.startsWith("#")).length + 122;
}
```

> Note 122: a quoted remark that spans
> two lines of the source.

1. First, check the result of step 122.
2. Then write it down.

---

## Section 123: the sync work

This section describes step 123 of the plan. It keeps the **file on disk** as the source of truth,
and reads it again when it changes; see [the overview](#overview) and `module_123.ts`.

- Read the file and split it into blocks
- Keep each block's source lines
  - nested: map a selection back to its lines
  - nested: re-render only what changed
- Measure step 123 on a large file

| Step | Owner | Estimate |
|------|-------|---------:|
| 123.1 | agent | 5 h |
| 123.2 | reviewer | 1 h |

```ts
export function step123(text: string): number {
  const lines = text.split("\n");
  return lines.filter((l) => l.startsWith("#")).length + 123;
}
```

> Note 123: a quoted remark that spans
> two lines of the source.

1. First, check the result of step 123.
2. Then write it down.

---

## Section 124: the export work

This section describes step 124 of the plan. It keeps the **file on disk** as the source of truth,
and reads it again when it changes; see [the overview](#overview) and `module_124.ts`.

- Read the file and split it into blocks
- Keep each block's source lines
  - nested: map a selection back to its lines
  - nested: re-render only what changed
- Measure step 124 on a large file

| Step | Owner | Estimate |
|------|-------|---------:|
| 124.1 | agent | 6 h |
| 124.2 | reviewer | 2 h |

```ts
export function step124(text: string): number {
  const lines = text.split("\n");
  return lines.filter((l) => l.startsWith("#")).length + 124;
}
```

> Note 124: a quoted remark that spans
> two lines of the source.

1. First, check the result of step 124.
2. Then write it down.

---

## Section 125: the parser work

This section describes step 125 of the plan. It keeps the **file on disk** as the source of truth,
and reads it again when it changes; see [the overview](#overview) and `module_125.ts`.

- Read the file and split it into blocks
- Keep each block's source lines
  - nested: map a selection back to its lines
  - nested: re-render only what changed
- Measure step 125 on a large file

| Step | Owner | Estimate |
|------|-------|---------:|
| 125.1 | agent | 7 h |
| 125.2 | reviewer | 3 h |

```ts
export function step125(text: string): number {
  const lines = text.split("\n");
  return lines.filter((l) => l.startsWith("#")).length + 125;
}
```

> Note 125: a quoted remark that spans
> two lines of the source.

1. First, check the result of step 125.
2. Then write it down.

---

## Section 126: the store work

This section describes step 126 of the plan. It keeps the **file on disk** as the source of truth,
and reads it again when it changes; see [the overview](#overview) and `module_126.ts`.

- Read the file and split it into blocks
- Keep each block's source lines
  - nested: map a selection back to its lines
  - nested: re-render only what changed
- Measure step 126 on a large file

| Step | Owner | Estimate |
|------|-------|---------:|
| 126.1 | agent | 1 h |
| 126.2 | reviewer | 1 h |

```ts
export function step126(text: string): number {
  const lines = text.split("\n");
  return lines.filter((l) => l.startsWith("#")).length + 126;
}
```

> Note 126: a quoted remark that spans
> two lines of the source.

1. First, check the result of step 126.
2. Then write it down.

---

## Section 127: the view work

This section describes step 127 of the plan. It keeps the **file on disk** as the source of truth,
and reads it again when it changes; see [the overview](#overview) and `module_127.ts`.

- Read the file and split it into blocks
- Keep each block's source lines
  - nested: map a selection back to its lines
  - nested: re-render only what changed
- Measure step 127 on a large file

| Step | Owner | Estimate |
|------|-------|---------:|
| 127.1 | agent | 2 h |
| 127.2 | reviewer | 2 h |

```ts
export function step127(text: string): number {
  const lines = text.split("\n");
  return lines.filter((l) => l.startsWith("#")).length + 127;
}
```

> Note 127: a quoted remark that spans
> two lines of the source.

1. First, check the result of step 127.
2. Then write it down.

---

## Section 128: the sync work

This section describes step 128 of the plan. It keeps the **file on disk** as the source of truth,
and reads it again when it changes; see [the overview](#overview) and `module_128.ts`.

- Read the file and split it into blocks
- Keep each block's source lines
  - nested: map a selection back to its lines
  - nested: re-render only what changed
- Measure step 128 on a large file

| Step | Owner | Estimate |
|------|-------|---------:|
| 128.1 | agent | 3 h |
| 128.2 | reviewer | 3 h |

```ts
export function step128(text: string): number {
  const lines = text.split("\n");
  return lines.filter((l) => l.startsWith("#")).length + 128;
}
```

> Note 128: a quoted remark that spans
> two lines of the source.

1. First, check the result of step 128.
2. Then write it down.

---

## Section 129: the export work

This section describes step 129 of the plan. It keeps the **file on disk** as the source of truth,
and reads it again when it changes; see [the overview](#overview) and `module_129.ts`.

- Read the file and split it into blocks
- Keep each block's source lines
  - nested: map a selection back to its lines
  - nested: re-render only what changed
- Measure step 129 on a large file

| Step | Owner | Estimate |
|------|-------|---------:|
| 129.1 | agent | 4 h |
| 129.2 | reviewer | 1 h |

```ts
export function step129(text: string): number {
  const lines = text.split("\n");
  return lines.filter((l) => l.startsWith("#")).length + 129;
}
```

> Note 129: a quoted remark that spans
> two lines of the source.

1. First, check the result of step 129.
2. Then write it down.

---

## Section 130: the parser work

This section describes step 130 of the plan. It keeps the **file on disk** as the source of truth,
and reads it again when it changes; see [the overview](#overview) and `module_130.ts`.

- Read the file and split it into blocks
- Keep each block's source lines
  - nested: map a selection back to its lines
  - nested: re-render only what changed
- Measure step 130 on a large file

| Step | Owner | Estimate |
|------|-------|---------:|
| 130.1 | agent | 5 h |
| 130.2 | reviewer | 2 h |

```ts
export function step130(text: string): number {
  const lines = text.split("\n");
  return lines.filter((l) => l.startsWith("#")).length + 130;
}
```

> Note 130: a quoted remark that spans
> two lines of the source.

1. First, check the result of step 130.
2. Then write it down.

---

## Section 131: the store work

This section describes step 131 of the plan. It keeps the **file on disk** as the source of truth,
and reads it again when it changes; see [the overview](#overview) and `module_131.ts`.

- Read the file and split it into blocks
- Keep each block's source lines
  - nested: map a selection back to its lines
  - nested: re-render only what changed
- Measure step 131 on a large file

| Step | Owner | Estimate |
|------|-------|---------:|
| 131.1 | agent | 6 h |
| 131.2 | reviewer | 3 h |

```ts
export function step131(text: string): number {
  const lines = text.split("\n");
  return lines.filter((l) => l.startsWith("#")).length + 131;
}
```

> Note 131: a quoted remark that spans
> two lines of the source.

1. First, check the result of step 131.
2. Then write it down.

---

## Section 132: the view work

This section describes step 132 of the plan. It keeps the **file on disk** as the source of truth,
and reads it again when it changes; see [the overview](#overview) and `module_132.ts`.

- Read the file and split it into blocks
- Keep each block's source lines
  - nested: map a selection back to its lines
  - nested: re-render only what changed
- Measure step 132 on a large file

| Step | Owner | Estimate |
|------|-------|---------:|
| 132.1 | agent | 7 h |
| 132.2 | reviewer | 1 h |

```ts
export function step132(text: string): number {
  const lines = text.split("\n");
  return lines.filter((l) => l.startsWith("#")).length + 132;
}
```

> Note 132: a quoted remark that spans
> two lines of the source.

1. First, check the result of step 132.
2. Then write it down.

---

## Section 133: the sync work

This section describes step 133 of the plan. It keeps the **file on disk** as the source of truth,
and reads it again when it changes; see [the overview](#overview) and `module_133.ts`.

- Read the file and split it into blocks
- Keep each block's source lines
  - nested: map a selection back to its lines
  - nested: re-render only what changed
- Measure step 133 on a large file

| Step | Owner | Estimate |
|------|-------|---------:|
| 133.1 | agent | 1 h |
| 133.2 | reviewer | 2 h |

```ts
export function step133(text: string): number {
  const lines = text.split("\n");
  return lines.filter((l) => l.startsWith("#")).length + 133;
}
```

> Note 133: a quoted remark that spans
> two lines of the source.

1. First, check the result of step 133.
2. Then write it down.

---

## Section 134: the export work

This section describes step 134 of the plan. It keeps the **file on disk** as the source of truth,
and reads it again when it changes; see [the overview](#overview) and `module_134.ts`.

- Read the file and split it into blocks
- Keep each block's source lines
  - nested: map a selection back to its lines
  - nested: re-render only what changed
- Measure step 134 on a large file

| Step | Owner | Estimate |
|------|-------|---------:|
| 134.1 | agent | 2 h |
| 134.2 | reviewer | 3 h |

```ts
export function step134(text: string): number {
  const lines = text.split("\n");
  return lines.filter((l) => l.startsWith("#")).length + 134;
}
```

> Note 134: a quoted remark that spans
> two lines of the source.

1. First, check the result of step 134.
2. Then write it down.

---

## Section 135: the parser work

This section describes step 135 of the plan. It keeps the **file on disk** as the source of truth,
and reads it again when it changes; see [the overview](#overview) and `module_135.ts`.

- Read the file and split it into blocks
- Keep each block's source lines
  - nested: map a selection back to its lines
  - nested: re-render only what changed
- Measure step 135 on a large file

| Step | Owner | Estimate |
|------|-------|---------:|
| 135.1 | agent | 3 h |
| 135.2 | reviewer | 1 h |

```ts
export function step135(text: string): number {
  const lines = text.split("\n");
  return lines.filter((l) => l.startsWith("#")).length + 135;
}
```

> Note 135: a quoted remark that spans
> two lines of the source.

1. First, check the result of step 135.
2. Then write it down.

---

## Section 136: the store work

This section describes step 136 of the plan. It keeps the **file on disk** as the source of truth,
and reads it again when it changes; see [the overview](#overview) and `module_136.ts`.

- Read the file and split it into blocks
- Keep each block's source lines
  - nested: map a selection back to its lines
  - nested: re-render only what changed
- Measure step 136 on a large file

| Step | Owner | Estimate |
|------|-------|---------:|
| 136.1 | agent | 4 h |
| 136.2 | reviewer | 2 h |

```ts
export function step136(text: string): number {
  const lines = text.split("\n");
  return lines.filter((l) => l.startsWith("#")).length + 136;
}
```

> Note 136: a quoted remark that spans
> two lines of the source.

1. First, check the result of step 136.
2. Then write it down.

---

## Section 137: the view work

This section describes step 137 of the plan. It keeps the **file on disk** as the source of truth,
and reads it again when it changes; see [the overview](#overview) and `module_137.ts`.

- Read the file and split it into blocks
- Keep each block's source lines
  - nested: map a selection back to its lines
  - nested: re-render only what changed
- Measure step 137 on a large file

| Step | Owner | Estimate |
|------|-------|---------:|
| 137.1 | agent | 5 h |
| 137.2 | reviewer | 3 h |

```ts
export function step137(text: string): number {
  const lines = text.split("\n");
  return lines.filter((l) => l.startsWith("#")).length + 137;
}
```

> Note 137: a quoted remark that spans
> two lines of the source.

1. First, check the result of step 137.
2. Then write it down.

---

## Section 138: the sync work

This section describes step 138 of the plan. It keeps the **file on disk** as the source of truth,
and reads it again when it changes; see [the overview](#overview) and `module_138.ts`.

- Read the file and split it into blocks
- Keep each block's source lines
  - nested: map a selection back to its lines
  - nested: re-render only what changed
- Measure step 138 on a large file

| Step | Owner | Estimate |
|------|-------|---------:|
| 138.1 | agent | 6 h |
| 138.2 | reviewer | 1 h |

```ts
export function step138(text: string): number {
  const lines = text.split("\n");
  return lines.filter((l) => l.startsWith("#")).length + 138;
}
```

> Note 138: a quoted remark that spans
> two lines of the source.

1. First, check the result of step 138.
2. Then write it down.

---

## Section 139: the export work

This section describes step 139 of the plan. It keeps the **file on disk** as the source of truth,
and reads it again when it changes; see [the overview](#overview) and `module_139.ts`.

- Read the file and split it into blocks
- Keep each block's source lines
  - nested: map a selection back to its lines
  - nested: re-render only what changed
- Measure step 139 on a large file

| Step | Owner | Estimate |
|------|-------|---------:|
| 139.1 | agent | 7 h |
| 139.2 | reviewer | 2 h |

```ts
export function step139(text: string): number {
  const lines = text.split("\n");
  return lines.filter((l) => l.startsWith("#")).length + 139;
}
```

> Note 139: a quoted remark that spans
> two lines of the source.

1. First, check the result of step 139.
2. Then write it down.

---

## Section 140: the parser work

This section describes step 140 of the plan. It keeps the **file on disk** as the source of truth,
and reads it again when it changes; see [the overview](#overview) and `module_140.ts`.

- Read the file and split it into blocks
- Keep each block's source lines
  - nested: map a selection back to its lines
  - nested: re-render only what changed
- Measure step 140 on a large file

| Step | Owner | Estimate |
|------|-------|---------:|
| 140.1 | agent | 1 h |
| 140.2 | reviewer | 3 h |

```ts
export function step140(text: string): number {
  const lines = text.split("\n");
  return lines.filter((l) => l.startsWith("#")).length + 140;
}
```

> Note 140: a quoted remark that spans
> two lines of the source.

1. First, check the result of step 140.
2. Then write it down.

---

## Section 141: the store work

This section describes step 141 of the plan. It keeps the **file on disk** as the source of truth,
and reads it again when it changes; see [the overview](#overview) and `module_141.ts`.

- Read the file and split it into blocks
- Keep each block's source lines
  - nested: map a selection back to its lines
  - nested: re-render only what changed
- Measure step 141 on a large file

| Step | Owner | Estimate |
|------|-------|---------:|
| 141.1 | agent | 2 h |
| 141.2 | reviewer | 1 h |

```ts
export function step141(text: string): number {
  const lines = text.split("\n");
  return lines.filter((l) => l.startsWith("#")).length + 141;
}
```

> Note 141: a quoted remark that spans
> two lines of the source.

1. First, check the result of step 141.
2. Then write it down.

---

## Section 142: the view work

This section describes step 142 of the plan. It keeps the **file on disk** as the source of truth,
and reads it again when it changes; see [the overview](#overview) and `module_142.ts`.

- Read the file and split it into blocks
- Keep each block's source lines
  - nested: map a selection back to its lines
  - nested: re-render only what changed
- Measure step 142 on a large file

| Step | Owner | Estimate |
|------|-------|---------:|
| 142.1 | agent | 3 h |
| 142.2 | reviewer | 2 h |

```ts
export function step142(text: string): number {
  const lines = text.split("\n");
  return lines.filter((l) => l.startsWith("#")).length + 142;
}
```

> Note 142: a quoted remark that spans
> two lines of the source.

1. First, check the result of step 142.
2. Then write it down.

---

## Section 143: the sync work

This section describes step 143 of the plan. It keeps the **file on disk** as the source of truth,
and reads it again when it changes; see [the overview](#overview) and `module_143.ts`.

- Read the file and split it into blocks
- Keep each block's source lines
  - nested: map a selection back to its lines
  - nested: re-render only what changed
- Measure step 143 on a large file

| Step | Owner | Estimate |
|------|-------|---------:|
| 143.1 | agent | 4 h |
| 143.2 | reviewer | 3 h |

```ts
export function step143(text: string): number {
  const lines = text.split("\n");
  return lines.filter((l) => l.startsWith("#")).length + 143;
}
```

> Note 143: a quoted remark that spans
> two lines of the source.

1. First, check the result of step 143.
2. Then write it down.

---

## Section 144: the export work

This section describes step 144 of the plan. It keeps the **file on disk** as the source of truth,
and reads it again when it changes; see [the overview](#overview) and `module_144.ts`.

- Read the file and split it into blocks
- Keep each block's source lines
  - nested: map a selection back to its lines
  - nested: re-render only what changed
- Measure step 144 on a large file

| Step | Owner | Estimate |
|------|-------|---------:|
| 144.1 | agent | 5 h |
| 144.2 | reviewer | 1 h |

```ts
export function step144(text: string): number {
  const lines = text.split("\n");
  return lines.filter((l) => l.startsWith("#")).length + 144;
}
```

> Note 144: a quoted remark that spans
> two lines of the source.

1. First, check the result of step 144.
2. Then write it down.

---

## Section 145: the parser work

This section describes step 145 of the plan. It keeps the **file on disk** as the source of truth,
and reads it again when it changes; see [the overview](#overview) and `module_145.ts`.

- Read the file and split it into blocks
- Keep each block's source lines
  - nested: map a selection back to its lines
  - nested: re-render only what changed
- Measure step 145 on a large file

| Step | Owner | Estimate |
|------|-------|---------:|
| 145.1 | agent | 6 h |
| 145.2 | reviewer | 2 h |

```ts
export function step145(text: string): number {
  const lines = text.split("\n");
  return lines.filter((l) => l.startsWith("#")).length + 145;
}
```

> Note 145: a quoted remark that spans
> two lines of the source.

1. First, check the result of step 145.
2. Then write it down.

---

## Section 146: the store work

This section describes step 146 of the plan. It keeps the **file on disk** as the source of truth,
and reads it again when it changes; see [the overview](#overview) and `module_146.ts`.

- Read the file and split it into blocks
- Keep each block's source lines
  - nested: map a selection back to its lines
  - nested: re-render only what changed
- Measure step 146 on a large file

| Step | Owner | Estimate |
|------|-------|---------:|
| 146.1 | agent | 7 h |
| 146.2 | reviewer | 3 h |

```ts
export function step146(text: string): number {
  const lines = text.split("\n");
  return lines.filter((l) => l.startsWith("#")).length + 146;
}
```

> Note 146: a quoted remark that spans
> two lines of the source.

1. First, check the result of step 146.
2. Then write it down.

---

## Section 147: the view work

This section describes step 147 of the plan. It keeps the **file on disk** as the source of truth,
and reads it again when it changes; see [the overview](#overview) and `module_147.ts`.

- Read the file and split it into blocks
- Keep each block's source lines
  - nested: map a selection back to its lines
  - nested: re-render only what changed
- Measure step 147 on a large file

| Step | Owner | Estimate |
|------|-------|---------:|
| 147.1 | agent | 1 h |
| 147.2 | reviewer | 1 h |

```ts
export function step147(text: string): number {
  const lines = text.split("\n");
  return lines.filter((l) => l.startsWith("#")).length + 147;
}
```

> Note 147: a quoted remark that spans
> two lines of the source.

1. First, check the result of step 147.
2. Then write it down.

---

## Section 148: the sync work

This section describes step 148 of the plan. It keeps the **file on disk** as the source of truth,
and reads it again when it changes; see [the overview](#overview) and `module_148.ts`.

- Read the file and split it into blocks
- Keep each block's source lines
  - nested: map a selection back to its lines
  - nested: re-render only what changed
- Measure step 148 on a large file

| Step | Owner | Estimate |
|------|-------|---------:|
| 148.1 | agent | 2 h |
| 148.2 | reviewer | 2 h |

```ts
export function step148(text: string): number {
  const lines = text.split("\n");
  return lines.filter((l) => l.startsWith("#")).length + 148;
}
```

> Note 148: a quoted remark that spans
> two lines of the source.

1. First, check the result of step 148.
2. Then write it down.

---

## Section 149: the export work

This section describes step 149 of the plan. It keeps the **file on disk** as the source of truth,
and reads it again when it changes; see [the overview](#overview) and `module_149.ts`.

- Read the file and split it into blocks
- Keep each block's source lines
  - nested: map a selection back to its lines
  - nested: re-render only what changed
- Measure step 149 on a large file

| Step | Owner | Estimate |
|------|-------|---------:|
| 149.1 | agent | 3 h |
| 149.2 | reviewer | 3 h |

```ts
export function step149(text: string): number {
  const lines = text.split("\n");
  return lines.filter((l) => l.startsWith("#")).length + 149;
}
```

> Note 149: a quoted remark that spans
> two lines of the source.

1. First, check the result of step 149.
2. Then write it down.

---

## Section 150: the parser work

This section describes step 150 of the plan. It keeps the **file on disk** as the source of truth,
and reads it again when it changes; see [the overview](#overview) and `module_150.ts`.

- Read the file and split it into blocks
- Keep each block's source lines
  - nested: map a selection back to its lines
  - nested: re-render only what changed
- Measure step 150 on a large file

| Step | Owner | Estimate |
|------|-------|---------:|
| 150.1 | agent | 4 h |
| 150.2 | reviewer | 1 h |

```ts
export function step150(text: string): number {
  const lines = text.split("\n");
  return lines.filter((l) => l.startsWith("#")).length + 150;
}
```

> Note 150: a quoted remark that spans
> two lines of the source.

1. First, check the result of step 150.
2. Then write it down.

---

## Section 151: the store work

This section describes step 151 of the plan. It keeps the **file on disk** as the source of truth,
and reads it again when it changes; see [the overview](#overview) and `module_151.ts`.

- Read the file and split it into blocks
- Keep each block's source lines
  - nested: map a selection back to its lines
  - nested: re-render only what changed
- Measure step 151 on a large file

| Step | Owner | Estimate |
|------|-------|---------:|
| 151.1 | agent | 5 h |
| 151.2 | reviewer | 2 h |

```ts
export function step151(text: string): number {
  const lines = text.split("\n");
  return lines.filter((l) => l.startsWith("#")).length + 151;
}
```

> Note 151: a quoted remark that spans
> two lines of the source.

1. First, check the result of step 151.
2. Then write it down.

---

## Section 152: the view work

This section describes step 152 of the plan. It keeps the **file on disk** as the source of truth,
and reads it again when it changes; see [the overview](#overview) and `module_152.ts`.

- Read the file and split it into blocks
- Keep each block's source lines
  - nested: map a selection back to its lines
  - nested: re-render only what changed
- Measure step 152 on a large file

| Step | Owner | Estimate |
|------|-------|---------:|
| 152.1 | agent | 6 h |
| 152.2 | reviewer | 3 h |

```ts
export function step152(text: string): number {
  const lines = text.split("\n");
  return lines.filter((l) => l.startsWith("#")).length + 152;
}
```

> Note 152: a quoted remark that spans
> two lines of the source.

1. First, check the result of step 152.
2. Then write it down.

---

## Section 153: the sync work

This section describes step 153 of the plan. It keeps the **file on disk** as the source of truth,
and reads it again when it changes; see [the overview](#overview) and `module_153.ts`.

- Read the file and split it into blocks
- Keep each block's source lines
  - nested: map a selection back to its lines
  - nested: re-render only what changed
- Measure step 153 on a large file

| Step | Owner | Estimate |
|------|-------|---------:|
| 153.1 | agent | 7 h |
| 153.2 | reviewer | 1 h |

```ts
export function step153(text: string): number {
  const lines = text.split("\n");
  return lines.filter((l) => l.startsWith("#")).length + 153;
}
```

> Note 153: a quoted remark that spans
> two lines of the source.

1. First, check the result of step 153.
2. Then write it down.

---

## Section 154: the export work

This section describes step 154 of the plan. It keeps the **file on disk** as the source of truth,
and reads it again when it changes; see [the overview](#overview) and `module_154.ts`.

- Read the file and split it into blocks
- Keep each block's source lines
  - nested: map a selection back to its lines
  - nested: re-render only what changed
- Measure step 154 on a large file

| Step | Owner | Estimate |
|------|-------|---------:|
| 154.1 | agent | 1 h |
| 154.2 | reviewer | 2 h |

```ts
export function step154(text: string): number {
  const lines = text.split("\n");
  return lines.filter((l) => l.startsWith("#")).length + 154;
}
```

> Note 154: a quoted remark that spans
> two lines of the source.

1. First, check the result of step 154.
2. Then write it down.

---

## Section 155: the parser work

This section describes step 155 of the plan. It keeps the **file on disk** as the source of truth,
and reads it again when it changes; see [the overview](#overview) and `module_155.ts`.

- Read the file and split it into blocks
- Keep each block's source lines
  - nested: map a selection back to its lines
  - nested: re-render only what changed
- Measure step 155 on a large file

| Step | Owner | Estimate |
|------|-------|---------:|
| 155.1 | agent | 2 h |
| 155.2 | reviewer | 3 h |

```ts
export function step155(text: string): number {
  const lines = text.split("\n");
  return lines.filter((l) => l.startsWith("#")).length + 155;
}
```

> Note 155: a quoted remark that spans
> two lines of the source.

1. First, check the result of step 155.
2. Then write it down.

---

## Section 156: the store work

This section describes step 156 of the plan. It keeps the **file on disk** as the source of truth,
and reads it again when it changes; see [the overview](#overview) and `module_156.ts`.

- Read the file and split it into blocks
- Keep each block's source lines
  - nested: map a selection back to its lines
  - nested: re-render only what changed
- Measure step 156 on a large file

| Step | Owner | Estimate |
|------|-------|---------:|
| 156.1 | agent | 3 h |
| 156.2 | reviewer | 1 h |

```ts
export function step156(text: string): number {
  const lines = text.split("\n");
  return lines.filter((l) => l.startsWith("#")).length + 156;
}
```

> Note 156: a quoted remark that spans
> two lines of the source.

1. First, check the result of step 156.
2. Then write it down.

---

## Section 157: the view work

This section describes step 157 of the plan. It keeps the **file on disk** as the source of truth,
and reads it again when it changes; see [the overview](#overview) and `module_157.ts`.

- Read the file and split it into blocks
- Keep each block's source lines
  - nested: map a selection back to its lines
  - nested: re-render only what changed
- Measure step 157 on a large file

| Step | Owner | Estimate |
|------|-------|---------:|
| 157.1 | agent | 4 h |
| 157.2 | reviewer | 2 h |

```ts
export function step157(text: string): number {
  const lines = text.split("\n");
  return lines.filter((l) => l.startsWith("#")).length + 157;
}
```

> Note 157: a quoted remark that spans
> two lines of the source.

1. First, check the result of step 157.
2. Then write it down.

---

## Section 158: the sync work

This section describes step 158 of the plan. It keeps the **file on disk** as the source of truth,
and reads it again when it changes; see [the overview](#overview) and `module_158.ts`.

- Read the file and split it into blocks
- Keep each block's source lines
  - nested: map a selection back to its lines
  - nested: re-render only what changed
- Measure step 158 on a large file

| Step | Owner | Estimate |
|------|-------|---------:|
| 158.1 | agent | 5 h |
| 158.2 | reviewer | 3 h |

```ts
export function step158(text: string): number {
  const lines = text.split("\n");
  return lines.filter((l) => l.startsWith("#")).length + 158;
}
```

> Note 158: a quoted remark that spans
> two lines of the source.

1. First, check the result of step 158.
2. Then write it down.

---

## Section 159: the export work

This section describes step 159 of the plan. It keeps the **file on disk** as the source of truth,
and reads it again when it changes; see [the overview](#overview) and `module_159.ts`.

- Read the file and split it into blocks
- Keep each block's source lines
  - nested: map a selection back to its lines
  - nested: re-render only what changed
- Measure step 159 on a large file

| Step | Owner | Estimate |
|------|-------|---------:|
| 159.1 | agent | 6 h |
| 159.2 | reviewer | 1 h |

```ts
export function step159(text: string): number {
  const lines = text.split("\n");
  return lines.filter((l) => l.startsWith("#")).length + 159;
}
```

> Note 159: a quoted remark that spans
> two lines of the source.

1. First, check the result of step 159.
2. Then write it down.

---

## Section 160: the parser work

This section describes step 160 of the plan. It keeps the **file on disk** as the source of truth,
and reads it again when it changes; see [the overview](#overview) and `module_160.ts`.

- Read the file and split it into blocks
- Keep each block's source lines
  - nested: map a selection back to its lines
  - nested: re-render only what changed
- Measure step 160 on a large file

| Step | Owner | Estimate |
|------|-------|---------:|
| 160.1 | agent | 7 h |
| 160.2 | reviewer | 2 h |

```ts
export function step160(text: string): number {
  const lines = text.split("\n");
  return lines.filter((l) => l.startsWith("#")).length + 160;
}
```

> Note 160: a quoted remark that spans
> two lines of the source.

1. First, check the result of step 160.
2. Then write it down.

---

## Section 161: the store work

This section describes step 161 of the plan. It keeps the **file on disk** as the source of truth,
and reads it again when it changes; see [the overview](#overview) and `module_161.ts`.

- Read the file and split it into blocks
- Keep each block's source lines
  - nested: map a selection back to its lines
  - nested: re-render only what changed
- Measure step 161 on a large file

| Step | Owner | Estimate |
|------|-------|---------:|
| 161.1 | agent | 1 h |
| 161.2 | reviewer | 3 h |

```ts
export function step161(text: string): number {
  const lines = text.split("\n");
  return lines.filter((l) => l.startsWith("#")).length + 161;
}
```

> Note 161: a quoted remark that spans
> two lines of the source.

1. First, check the result of step 161.
2. Then write it down.

---

## Section 162: the view work

This section describes step 162 of the plan. It keeps the **file on disk** as the source of truth,

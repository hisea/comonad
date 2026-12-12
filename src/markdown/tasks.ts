// Task lists in Markdown source: which source line a rendered task's box
// belongs to, and the box turned on or off. A `TextView` reports a press on a
// task's box by its index among the document's tasks, counted in reading
// order; the source's task lines are the lines with a `[ ]`-style box after a
// list marker, in that order.

const TASK_LINE = /^(?:\s*)(?:[-*+]|\d{1,9}[.)])(?:[ \t]+)\[[^\]\n]\](?:[ \t]|$)/;

/** The source line of the task with `index` among `source`'s task lines, or -1. */
export function taskLineOf(source: string, index: number): number {
  if (index < 0) return -1;
  const lines = source.split("\n");
  let n = 0;
  let fence: string | null = null;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const open = /^ {0,3}(`{3,}|~{3,})/.exec(line);
    if (fence) {
      if (open && open[1][0] === fence[0] && open[1].length >= fence.length) fence = null;
      continue;
    }
    if (open) {
      fence = open[1];
      continue;
    }
    if (!TASK_LINE.test(line)) continue;
    if (n === index) return i;
    n++;
  }
  return -1;
}

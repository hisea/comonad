// A name with the characters a fuzzy query matched picked out.

import { Text } from "nsh";

interface Segment {
  text: string;
  match: boolean;
}

function segments(text: string, positions: readonly number[]): Segment[] {
  if (positions.length === 0) return [{ text, match: false }];
  const out: Segment[] = [];
  const matched = new Set(positions);
  for (let i = 0; i < text.length; i++) {
    const match = matched.has(i);
    const last = out[out.length - 1];
    if (last && last.match === match) last.text += text[i];
    else out.push({ text: text[i], match });
  }
  return out;
}

export function Highlighted(props: { text: string; positions: readonly number[]; class?: string }) {
  return (
    <Text class={props.class}>
      <Each of={segments(props.text, props.positions)}>
        {(segment) => <Text class={segment().match ? "rounded-sm bg-find text-foreground" : ""}>{segment().text}</Text>}
      </Each>
    </Text>
  );
}

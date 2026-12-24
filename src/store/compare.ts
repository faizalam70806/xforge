// Finds the lines that differ between two texts.

export interface Line {
  kind: 'same' | 'old' | 'new';
  text: string;
  /** The number of the line in the old and in the new text, from 1. */
  old?: number;
  new?: number;
}

/** With more pairs than this in the changed middle, the middle counts as changed completely. */
const MAX_PAIRS = 4_000_000;

export function compareLines(before: string[], after: string[]): Line[] {
  let start = 0;
  while (start < before.length && start < after.length && before[start] === after[start]) start++;
  let end = 0;
  while (end < before.length - start && end < after.length - start && before.at(-1 - end) === after.at(-1 - end)) end++;

  const a = before.slice(start, before.length - end);
  const b = after.slice(start, after.length - end);
  const lines: Line[] = before.slice(0, start).map((text, i) => ({ kind: 'same', text, old: i + 1, new: i + 1 }));
  const old = (i: number): Line => ({ kind: 'old', text: a[i], old: start + i + 1 });
  const fresh = (j: number): Line => ({ kind: 'new', text: b[j], new: start + j + 1 });

  if (a.length * b.length > MAX_PAIRS) lines.push(...a.map((_, i) => old(i)), ...b.map((_, j) => fresh(j)));
  else {
    // length[i][j]: how many lines a from i and b from j have in common, in the same order.
    const width = b.length + 1;
    const length = new Uint32Array((a.length + 1) * width);
    for (let i = a.length - 1; i >= 0; i--) {
      for (let j = b.length - 1; j >= 0; j--) {
        length[i * width + j] = a[i] === b[j] ? length[(i + 1) * width + j + 1] + 1 : Math.max(length[(i + 1) * width + j], length[i * width + j + 1]);
      }
    }
    let i = 0;
    let j = 0;
    while (i < a.length || j < b.length) {
      if (i < a.length && j < b.length && a[i] === b[j]) lines.push({ kind: 'same', text: a[i], old: start + ++i, new: start + ++j });
      else if (j >= b.length || (i < a.length && length[(i + 1) * width + j] >= length[i * width + j + 1])) lines.push(old(i++));
      else lines.push(fresh(j++));
    }
  }
  const [x, y] = [before.length - end, after.length - end];
  lines.push(...before.slice(x).map((text, i): Line => ({ kind: 'same', text, old: x + i + 1, new: y + i + 1 })));
  return lines;
}

/** Leaves out long stretches without a change. A number stands for that many lines. */
export function foldLines(lines: Line[], around = 3): (Line | number)[] {
  const near = new Uint8Array(lines.length);
  lines.forEach((line, i) => {
    if (line.kind !== 'same') near.fill(1, Math.max(0, i - around), i + around + 1);
  });
  const folded: (Line | number)[] = [];
  let hidden = 0;
  const close = (): void => {
    if (hidden) folded.push(hidden);
    hidden = 0;
  };
  lines.forEach((line, i) => {
    if (!near[i]) return void hidden++;
    close();
    folded.push(line);
  });
  close();
  return folded;
}

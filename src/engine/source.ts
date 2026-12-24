// Source files, positions and the messages the engine gives about them.

export interface SourceFile {
  /** Stable key. The name can change, the id cannot. */
  id: string;
  name: string;
  text: string;
  /** Without a kind it is a file with X++ code. */
  kind?: 'class' | 'enum' | 'table';
}

export interface Position {
  line: number;
  col: number;
}

/**
 * What kind of message a diagnostic is. "unsupported" and "unknown" matter to the tests:
 * they mean that the playground does not know the answer, not that the code is wrong.
 */
export type DiagnosticCode = 'syntax' | 'type' | 'name' | 'unknown' | 'unsupported';

export interface Diagnostic {
  file: string;
  code: DiagnosticCode;
  message: string;
  start: number;
  end: number;
  line: number;
  col: number;
  endLine: number;
  endCol: number;
}

export function lineStarts(text: string): number[] {
  const starts = [0];
  for (let i = 0; i < text.length; i++) {
    if (text.charCodeAt(i) === 10) starts.push(i + 1);
  }
  return starts;
}

/** Line and column, both counted from 1, of an offset in the text. */
export function positionAt(starts: number[], offset: number): Position {
  let low = 0;
  let high = starts.length - 1;
  while (low < high) {
    const middle = (low + high + 1) >> 1;
    if (starts[middle] <= offset) low = middle;
    else high = middle - 1;
  }
  return { line: low + 1, col: offset - starts[low] + 1 };
}

/** Collects the messages of one file. Only the first message at a position is kept. */
export class DiagnosticBag {
  readonly items: Diagnostic[] = [];
  readonly file: SourceFile;
  readonly starts: number[];

  constructor(file: SourceFile) {
    this.file = file;
    this.starts = lineStarts(file.text);
  }

  add(code: DiagnosticCode, message: string, start: number, end: number): void {
    if (this.items.some((d) => d.start === start)) return;
    const from = positionAt(this.starts, start);
    const to = positionAt(this.starts, Math.max(end, start + 1));
    this.items.push({
      file: this.file.id,
      code,
      message,
      start,
      end: Math.max(end, start + 1),
      line: from.line,
      col: from.col,
      endLine: to.line,
      endCol: to.col,
    });
  }

  lineOf(offset: number): number {
    return positionAt(this.starts, offset).line;
  }

  unsupported(feature: string, start: number, end: number): void {
    this.add('unsupported', `Not supported yet: ${feature}`, start, end);
  }
}

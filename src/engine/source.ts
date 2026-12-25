// Source files, positions and the messages the engine gives about them.

export interface SourceFile {
  /** Stable key. The name can change, the id cannot. */
  id: string;
  name: string;
  text: string;
  /** Without a kind it is a file with X++ code. */
  kind?: 'class' | 'enum' | 'table' | 'form' | 'label' | 'sql' | 'text';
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

/** A change that solves the problem. The editor offers it with one click. */
export interface Fix {
  title: string;
  /** Offsets in the text of the file. */
  edits: { start: number; end: number; text: string }[];
}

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
  fixes?: Fix[];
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

/** Puts another text in the place of a part. */
export const change = (text: string, start: number, end: number, title = `Change to ${text}`): Fix => ({ title, edits: [{ start, end, text }] });

/** Collects the messages of one file. Only the first message at a position is kept. */
export class DiagnosticBag {
  readonly items: Diagnostic[] = [];
  readonly file: SourceFile;
  readonly starts: number[];

  constructor(file: SourceFile) {
    this.file = file;
    this.starts = lineStarts(file.text);
  }

  add(code: DiagnosticCode, message: string, start: number, end: number, fixes: Fix[] = []): void {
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
      ...(fixes.length ? { fixes } : {}),
    });
  }

  /** Adds a way out to a message that is there already. */
  offer(start: number, fix: Fix): void {
    const found = this.items.find((d) => d.start === start);
    if (found) found.fixes = [...(found.fixes ?? []), fix];
  }

  lineOf(offset: number): number {
    return positionAt(this.starts, offset).line;
  }

  unsupported(feature: string, start: number, end: number, fixes: Fix[] = []): void {
    this.add('unsupported', `Not supported yet: ${feature}`, start, end, fixes);
  }
}

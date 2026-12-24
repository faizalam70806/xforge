// Collects the messages of a run between two looks at the page.

import { MAX_LOG, MAX_LOG_TEXT, type LogItem } from './protocol.ts';

export interface LogUpdate {
  /** How many of the messages on the screen stay. retry and infolog.clear take messages back. */
  keep: number;
  items: LogItem[];
  /** Messages that were left out, because there are too many. */
  dropped: number;
}

export class LogBuffer {
  /** Messages of this run that count, shown or not. */
  private total = 0;
  private onScreen = 0;
  private waiting: LogItem[] = [];
  private changed = false;

  add(item: LogItem): void {
    this.total++;
    this.changed = true;
    if (this.total > MAX_LOG) return;
    const { text } = item;
    this.waiting.push(text.length > MAX_LOG_TEXT ? { ...item, text: `${text.slice(0, MAX_LOG_TEXT)}… (${text.length} characters)` } : item);
  }

  /** Keeps only the first messages. */
  cut(count: number): void {
    if (count >= this.total) return;
    this.total = count;
    this.changed = true;
    this.onScreen = Math.min(this.onScreen, count);
    this.waiting.length = Math.min(this.waiting.length, count - this.onScreen);
  }

  /** What changed since the last call. */
  take(): LogUpdate | undefined {
    if (!this.changed) return undefined;
    const update = { keep: this.onScreen, items: this.waiting, dropped: Math.max(0, this.total - MAX_LOG) };
    this.onScreen += this.waiting.length;
    this.waiting = [];
    this.changed = false;
    return update;
  }
}

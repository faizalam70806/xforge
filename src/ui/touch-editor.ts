// The editor for phones and tablets. The text field of the browser does the typing, so that every keyboard works.
// The colours, the line numbers and the marks lie below it, and a row of keys above the keyboard.

import type { Suggestion } from '../engine/complete.ts';
import { lineStarts, positionAt, type Diagnostic, type Fix } from '../engine/source.ts';
import { CODE_COLOURS } from './code-colours.ts';
import { h, icon, type IconName } from './dom.ts';
import type { CodeEditor, CodeLanguage, EditorEvents, ShowOptions } from './editor.ts';
import { fuzzy } from './fuzzy.ts';
import { colourLine, SQL_GRAMMAR, XPP_GRAMMAR, type ColouredLine } from './grammar.ts';
import { afterBrace, afterNewLine, History, insertSnippet, movedLines, type Edit } from './typing.ts';
import type { Theme } from './view-state.ts';

interface OpenFile {
  history: History;
  language: CodeLanguage;
  scroll: [number, number];
  errors: Diagnostic[];
  breaks: number[];
  stop?: { line: number; isTop: boolean };
}

/** A key above the keyboard: what it shows, and what it puts around the cursor when that is something else. */
type Sign = [label: string, before?: string, after?: string];
const XPP_SIGNS: Sign[] = [
  ['{ }', '{\n    ', '\n}'], ['( )', '(', ')'], ['" "', '"', '"'], [';'], ['.'], ['::'], ['='], ['=='], [','], ['+'], ['-'], ['*'], ['/'], ['<'], ['>'], ['!'], ['&&'], ['||'], ['[ ]', '[', ']'], ['_'], ['#'], ['//', '// '], ['%'],
];
const SQL_SIGNS: Sign[] = [['( )', '(', ')'], ["' '", "'", "'"], [','], ['*'], ['='], ['<'], ['>'], ['.'], ['@'], ['#'], [';'], ['[ ]', '[', ']'], ['--', '-- '], ['+'], ['-'], ['/'], ['%'], ['_']];
const TEXT_SIGNS: Sign[] = [[','], [';'], ['.'], ['"'], ['-'], ['/'], [':'], ['='], ['{'], ['}'], ['['], [']']];
const MOST_SUGGESTIONS = 24;
const ORDER: Record<Suggestion['kind'], number> = { variable: 9, value: 9, macro: 8, field: 7, method: 7, function: 5, class: 4, enum: 4, keyword: 3, snippet: 2 };

export class TouchEditor implements CodeEditor {
  readonly element: HTMLElement;
  private readonly events: EditorEvents;
  private readonly field: HTMLTextAreaElement;
  private readonly colours = h('div', { class: 'touch-colours', 'aria-hidden': 'true' });
  private readonly gutter = h('div', { class: 'touch-gutter', 'aria-hidden': 'true' });
  private readonly scroller: HTMLElement;
  private readonly help = h('div', { class: 'touch-help', role: 'status', hidden: true });
  private readonly keys = h('div', { class: 'touch-keys', role: 'toolbar', 'aria-label': 'Signs and suggestions', hidden: true });
  private readonly files = new Map<string, OpenFile>();
  /** What each line looks like now, so that only the lines that change are drawn again. */
  private drawn: string[] = [];
  private readonly coloured = new Map<string, ColouredLine & { key: string }>();
  private id = '';
  private asked = 0;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private suggestions: { start: number; items: Suggestion[] } | undefined;
  /** The height of the window without a keyboard, for the width that it has now. */
  private tallest = { width: 0, height: 0 };

  constructor(events: EditorEvents) {
    this.events = events;
    this.field = h('textarea', {
      class: 'touch-field', 'aria-label': 'Code', spellcheck: 'false', autocapitalize: 'off', autocomplete: 'off', autocorrect: 'off', wrap: 'off', rows: 1,
    });
    this.scroller = h('div', { class: 'touch-scroll' }, h('div', { class: 'touch-sheet' }, this.gutter, h('div', { class: 'touch-text' }, this.colours, this.field)));
    this.element = h('div', { class: 'touch-editor' }, this.scroller, this.help, this.keys);

    this.field.addEventListener('input', (e) => this.typed(e as InputEvent));
    this.field.addEventListener('beforeinput', (e) => {
      if (e.inputType !== 'historyUndo' && e.inputType !== 'historyRedo') return;
      e.preventDefault();
      this.step(e.inputType === 'historyUndo' ? 'undo' : 'redo');
    });
    this.field.addEventListener('keydown', (e) => this.key(e));
    // The text field is as large as its text. It must never scroll by itself, or its text leaves the colours.
    this.field.addEventListener('scroll', () => this.field.scrollTo(0, 0));
    this.field.addEventListener('focus', () => (this.watchKeyboard(), this.showKeys()));
    this.field.addEventListener('blur', () => {
      this.watchKeyboard();
      this.suggestions = undefined;
      this.showKeys();
    });
    document.addEventListener('selectionchange', () => document.activeElement === this.field && this.moved());
    this.gutter.addEventListener('click', (e) => {
      const line = Number((e.target as HTMLElement).dataset.line);
      if (line && this.file?.language === 'xpp') events.toggleBreak(this.id, line);
    });
    // A tap on a key must not take the focus, or the keyboard goes away.
    for (const row of [this.keys, this.help]) row.addEventListener('mousedown', (e) => e.preventDefault());
    globalThis.visualViewport?.addEventListener('resize', () => this.watchKeyboard());
    this.watchKeyboard();
  }

  private get file(): OpenFile | undefined {
    return this.files.get(this.id);
  }

  private get text(): string {
    return this.file?.history.now.text ?? '';
  }

  // ---- what the page asks for

  show(id: string, text: string, { readOnly = false, language = 'xpp' }: ShowOptions = {}): void {
    this.field.readOnly = readOnly;
    if (id === this.id) return this.showKeys();
    if (this.file) this.file.scroll = [this.scroller.scrollLeft, this.scroller.scrollTop];
    this.id = id;
    let file = this.files.get(id);
    if (!file) this.files.set(id, (file = { history: new History(text), language, scroll: [0, 0], errors: [], breaks: [] }));
    if (file.history.now.text !== text) file.history.add({ text, from: 0, to: 0 }, false, performance.now());
    this.suggestions = undefined;
    this.put();
    this.scroller.scrollTo(...file.scroll);
    this.showKeys();
    this.tell();
  }

  close(id: string): void {
    this.files.delete(id);
    if (id === this.id) this.id = '';
  }

  setText(id: string, text: string): void {
    const file = this.files.get(id);
    if (!file || file.history.now.text === text) return;
    const { from, to } = file.history.now;
    file.history.add({ text, from: Math.min(from, text.length), to: Math.min(to, text.length) }, false, performance.now());
    if (id === this.id) this.put();
  }

  setErrors(id: string, errors: Diagnostic[]): void {
    const file = this.files.get(id);
    if (!file) return;
    file.errors = errors;
    if (id !== this.id) return;
    this.field.setAttribute('aria-invalid', String(errors.length > 0));
    this.draw();
    this.showHelp();
  }

  setBreaks(id: string, lines: number[]): void {
    const file = this.files.get(id);
    if (!file) return;
    file.breaks = lines;
    if (id === this.id) this.draw();
  }

  setStop(id: string, line: number | undefined, isTop = true): void {
    for (const file of this.files.values()) file.stop = undefined;
    const file = this.files.get(id);
    if (file && line !== undefined) file.stop = { line, isTop };
    this.draw();
  }

  reveal(line: number): void {
    const row = this.colours.children[line - 1] as HTMLElement | undefined;
    if (!row) return;
    const { scrollTop, clientHeight } = this.scroller;
    this.scroller.scrollLeft = 0;
    if (row.offsetTop < scrollTop + 8 || row.offsetTop > scrollTop + clientHeight - 90) this.scroller.scrollTop = row.offsetTop - clientHeight / 3;
  }

  apply(edits: Fix['edits']): void {
    let text = this.text;
    let end = 0;
    for (const edit of [...edits].sort((a, b) => b.start - a.start)) {
      text = text.slice(0, edit.start) + edit.text + text.slice(edit.end);
      end = edit.start + edit.text.length;
    }
    this.change(text, end, end);
    this.field.focus();
  }

  format(): void {
    const { id, text } = this;
    void this.events.format(text).then((after) => {
      if (after === undefined || id !== this.id || text !== this.text) return;
      const { line } = positionAt(lineStarts(text), this.field.selectionStart);
      const starts = lineStarts(after);
      const place = starts[Math.min(line, starts.length) - 1];
      this.change(after, place, place);
    });
  }

  goTo(line: number, col: number): void {
    const starts = lineStarts(this.text);
    const start = Math.min((starts[Math.min(line, starts.length) - 1] ?? 0) + col - 1, this.text.length);
    this.field.focus({ preventScroll: true });
    this.field.setSelectionRange(start, start);
    this.moved();
    this.reveal(line);
    this.showCaret();
  }

  /** The keyboard would come up and hide half of the page. So the text gets the focus only when somebody touches it. */
  focus(): void {}

  setTheme(theme: Theme): void {
    for (const [name, colour] of Object.entries(CODE_COLOURS[theme])) this.element.style.setProperty(`--code-${name}`, `#${colour}`);
  }

  // ---- typing

  private typed(e: InputEvent): void {
    const { value, selectionStart: at, selectionEnd: to } = this.field;
    const before = this.text;
    const isNew = value.length === before.length + 1;
    let edit: Edit | undefined;
    if (!e.isComposing && isNew && value[at - 1] === '\n') edit = afterNewLine(value, at, this.file!.language !== 'xpp');
    else if (!e.isComposing && isNew && value[at - 1] === '}' && this.file!.language === 'xpp') edit = afterBrace(value, at);
    if (edit) this.change(value.slice(0, edit.start) + edit.text + value.slice(edit.end), edit.from, edit.to, true);
    else this.change(value, at, to, true);
  }

  /** Takes over a new text and tells the page. */
  private change(text: string, from: number, to: number, isTyping = false): void {
    const { file, id } = this;
    if (!file || this.field.readOnly) return this.put();
    const before = file.history.now.text;
    file.history.add({ text, from, to }, isTyping, performance.now());
    this.afterChange(before, file, id);
    if (!isTyping) return;
    this.typedAt = performance.now();
    this.suggestSoon();
  }

  private step(way: 'undo' | 'redo'): void {
    const { file, id } = this;
    if (!file || this.field.readOnly) return;
    const before = file.history.now.text;
    if (!file.history[way]()) return;
    this.suggestions = undefined;
    this.afterChange(before, file, id);
  }

  private afterChange(before: string, file: OpenFile, id: string): void {
    const { text } = file.history.now;
    // The repairs were made for the text before.
    if (text !== before) file.errors = file.errors.map((d) => ({ ...d, fixes: undefined }));
    if (text !== before && before.split('\n').length !== text.split('\n').length) {
      const moved = movedLines(before, text);
      file.errors = file.errors.map((d) => ({ ...d, line: moved(d.line), endLine: moved(d.endLine) }));
      const breaks = [...new Set(file.breaks.map(moved))];
      if (breaks.join() !== file.breaks.join()) this.events.breaksMoved(id, (file.breaks = breaks));
    }
    this.put();
    this.showCaret();
    this.showKeys();
    this.tell();
    if (text !== before) this.events.changed(id, text);
  }

  /** Puts an edit in, as if somebody had typed it. */
  private insert({ start, end, text, from, to }: Edit): void {
    this.suggestions = undefined;
    this.change(this.text.slice(0, start) + text + this.text.slice(end), from, to);
    this.suggestSoon();
  }

  private insertSign([label, before = label, after = '']: Sign): void {
    const { selectionStart: start, selectionEnd: end } = this.field;
    const inside = this.text.slice(start, end);
    if (!before.includes('\n')) return this.insert({ start, end, text: before + inside + after, from: start + before.length, to: start + before.length + inside.length });
    this.insert(insertSnippet(this.text, start, end, `${before}$1${after}`));
  }

  private key(e: KeyboardEvent): void {
    const ctrl = (e.ctrlKey || e.metaKey) && !e.altKey;
    const letter = e.key.toLowerCase();
    if (ctrl && (letter === 'z' || letter === 'y')) this.step(letter === 'y' || e.shiftKey ? 'redo' : 'undo');
    else if (e.key === 'Tab' && !e.shiftKey && !ctrl && !this.field.readOnly) {
      if (this.suggestions?.items.length) this.accept(this.suggestions.items[0]);
      else this.insertSign(['tab', '    ']);
    } else if (e.key === 'Escape' && this.suggestions) {
      this.suggestions = undefined;
      this.showKeys();
    } else return;
    e.preventDefault();
    e.stopPropagation();
  }

  /** The cursor is somewhere else, without a change of the text. */
  private moved(): void {
    const { file, field: { selectionStart: from, selectionEnd: to, value } } = this;
    if (!file || value !== file.history.now.text || (from === file.history.now.from && to === file.history.now.to)) return;
    file.history.moved(from, to);
    if (this.suggestions) {
      this.suggestions = undefined;
      this.showKeys();
    }
    this.tell();
  }

  private tell(): void {
    const { line, col } = positionAt(lineStarts(this.text), this.field.selectionStart);
    this.events.cursor(line, col);
    this.showHelp();
  }

  // ---- drawing

  /** Brings the text field in line with the file. */
  private put(): void {
    const now = this.file?.history.now;
    if (!now) return;
    if (this.field.value !== now.text) this.field.value = now.text;
    if (this.field.selectionStart !== now.from || this.field.selectionEnd !== now.to) this.field.setSelectionRange(now.from, now.to);
    this.draw();
    this.field.scrollTo(0, 0);
  }

  private draw(): void {
    const { file } = this;
    if (!file) return;
    const marked = new Set([...file.breaks, file.stop?.line, ...file.errors.flatMap((d) => Array.from({ length: Math.min(d.endLine - d.line, 200) + 1 }, (_, n) => d.line + n))]);
    let state = 'root';
    const lines = this.text.split('\n').map((text, i) => {
      const read = this.coloursOf(text, state, file.language);
      state = read.state;
      if (!marked.has(i + 1)) return { pieces: read.pieces, errors: [], mark: '', key: read.key };
      const errors = file.errors.filter((d) => d.line <= i + 1 && i + 1 <= d.endLine).map((d) => ({ from: d.line === i + 1 ? d.col - 1 : 0, to: d.endLine === i + 1 ? d.endCol - 1 : text.length, isWarning: d.code === 'unsupported' }));
      const mark = [file.breaks.includes(i + 1) && 'break', file.stop?.line === i + 1 && (file.stop.isTop ? 'stop' : 'call')].filter(Boolean).join(' ');
      return { pieces: read.pieces, errors, mark, key: `${read.key} ${JSON.stringify(errors)} ${mark}` };
    });
    const old = this.drawn;
    this.drawn = lines.map((l) => l.key);
    let same = 0;
    while (same < old.length && same < lines.length && old[same] === this.drawn[same]) same++;
    let below = 0;
    while (below < Math.min(old.length, lines.length) - same && old[old.length - 1 - below] === this.drawn[lines.length - 1 - below]) below++;
    const fresh = lines.slice(same, lines.length - below);
    const replace = (box: HTMLElement, make: (line: (typeof lines)[number]) => HTMLElement): void => {
      const gone = [...box.children].slice(same, old.length - below);
      const next = box.children[old.length - below] ?? null;
      for (const element of gone) element.remove();
      for (const line of fresh) box.insertBefore(make(line), next);
    };
    replace(this.colours, drawLine);
    replace(this.gutter, ({ mark }) => h('span', { class: `touch-number ${mark}`.trim() }));
    // The numbers above the change stay, and so do the ones below when there are as many lines as before.
    const numbers = this.gutter.children;
    for (let i = same; i < (lines.length === old.length ? lines.length - below : lines.length); i++) {
      const element = numbers[i] as HTMLElement;
      element.textContent = element.dataset.line = String(i + 1);
    }
  }

  /** The colours of a line. Most lines are the same as a moment ago. */
  private coloursOf(text: string, state: string, language: CodeLanguage): ColouredLine & { key: string } {
    const key = `${language} ${state} ${text}`;
    let line = this.coloured.get(key);
    if (!line) {
      if (this.coloured.size > 20_000) this.coloured.clear();
      this.coloured.set(key, (line = { ...(language === 'text' ? { pieces: [{ text, kind: '' }], state } : colourLine(language === 'sql' ? SQL_GRAMMAR : XPP_GRAMMAR, text, state)), key }));
    }
    return line;
  }

  /** Scrolls so that the cursor can be seen. */
  private showCaret(): void {
    if (document.activeElement !== this.field) return;
    const { line, col } = positionAt(lineStarts(this.text), this.field.selectionEnd);
    const row = this.colours.children[line - 1] as HTMLElement | undefined;
    if (!row) return;
    let rest = col - 1;
    let x = 0;
    const walker = document.createTreeWalker(row, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode() as Text | null; node; node = walker.nextNode() as Text | null) {
      if (rest > node.length) {
        rest -= node.length;
        continue;
      }
      if (!rest) break;
      const range = document.createRange();
      range.setStart(node, 0);
      range.setEnd(node, rest);
      x = range.getBoundingClientRect().right - row.getBoundingClientRect().left;
      break;
    }
    const { scroller, gutter } = this;
    const width = scroller.clientWidth - gutter.offsetWidth;
    const [top, height] = [row.offsetTop, row.offsetHeight];
    if (top < scroller.scrollTop) scroller.scrollTop = top - 8;
    else if (top + height > scroller.scrollTop + scroller.clientHeight - 8) scroller.scrollTop = top + height + 8 - scroller.clientHeight;
    if (x < scroller.scrollLeft + 8) scroller.scrollLeft = Math.max(0, x - 40);
    else if (x > scroller.scrollLeft + width - 28) scroller.scrollLeft = x - width + 60;
  }

  // ---- suggestions, keys and help

  private suggestSoon(): void {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.suggest(), 60);
  }

  private async suggest(): Promise<void> {
    const { id, text, file } = this;
    const at = this.field.selectionStart;
    const nothing = (): void => {
      if (!this.suggestions) return;
      this.suggestions = undefined;
      this.showKeys();
    };
    if (!file || file.language === 'text' || at !== this.field.selectionEnd || this.field.readOnly) return nothing();
    const line = text.slice(text.lastIndexOf('\n', at - 1) + 1, at);
    const word = (file.language === 'sql' ? /[@#]{0,2}[\p{L}_][\p{L}\p{N}_@#$]*$|[@#]{1,2}$/u : /[a-z_]\w*$/i).exec(line)?.[0] ?? '';
    const lead = line.slice(0, line.length - word.length);
    const isLabel = file.language === 'xpp' && /["']@(\w+:)?$/.test(lead);
    if ((!word && !isLabel && !/(::|\.|#)$/.test(lead)) || /\d\.$/.test(lead) || (this.isWords(at) && !isLabel)) return nothing();
    const ask = ++this.asked;
    const all = await this.events.suggest(id, at);
    if (ask !== this.asked || id !== this.id || text !== this.text || at !== this.field.selectionStart) return;
    const snippets = new Set(all.filter((s) => s.kind === 'snippet').map((s) => s.label));
    const found = all
      .filter((s) => s.kind !== 'keyword' || !snippets.has(s.label))
      .flatMap((s) => {
        const match = fuzzy(word, s.label);
        return match && match.score > 5 * word.length - 4 ? [{ s, score: match.score + ORDER[s.kind] }] : [];
      });
    // Letters from all over a name only count when no name has the word in one piece. A finished word needs no help.
    const isKnown = found.some(({ s }) => s.label === word && !isCall(s));
    const least = isKnown ? Infinity : found.some(({ score }) => score > 50) ? 50 : -Infinity;
    const items = found
      .filter(({ s, score }) => score > least || (isKnown && s.label !== word && s.label.toLowerCase().startsWith(word.toLowerCase())))
      .sort((a, b) => b.score - a.score || (a.s.label < b.s.label ? -1 : 1))
      .slice(0, MOST_SUGGESTIONS)
      .map(({ s }) => s);
    this.suggestions = items.length ? { start: at - word.length, items } : undefined;
    this.showKeys();
  }

  /** Is this place inside of a text or a comment? */
  private isWords(at: number): boolean {
    const { file, text } = this;
    const lines = text.slice(0, at).split('\n');
    let state = 'root';
    for (const line of lines.slice(0, -1)) state = this.coloursOf(line, state, file!.language).state;
    const last = this.coloursOf(lines.at(-1)!, state, file!.language).pieces.at(-1);
    return last !== undefined && (last.kind === 'comment' || (last.kind === 'string' && !/^@?(["']).*\1$/.test(last.text)));
  }

  private accept(item: Suggestion): void {
    const { suggestions, field: { selectionStart: end } } = this;
    if (!suggestions) return;
    const { start } = suggestions;
    if (item.insert) return this.insert(insertSnippet(this.text, start, end, item.insert));
    const isOpen = this.text[end] === '(' || !isCall(item) || (this.file!.language === 'sql' && item.detail === 'procedure');
    const text = isOpen ? item.label : `${item.label}()`;
    // Without parameters, the cursor goes behind the brackets.
    const place = start + text.length - (isOpen || item.detail.includes('()') ? 0 : 1);
    this.insert({ start, end, text, from: place, to: place });
  }

  private showKeys(): void {
    const { file, keys, suggestions } = this;
    keys.hidden = !file || this.field.readOnly || document.activeElement !== this.field;
    if (keys.hidden || !file) return;
    const button = (label: string, press: () => void, className: string, content: Node | string, isOff = false): HTMLElement =>
      h('button', { type: 'button', class: className, tabindex: -1, 'aria-label': label, disabled: isOff, onclick: press }, content);
    if (suggestions) {
      keys.replaceChildren(...suggestions.items.map((item) => button(item.label, () => this.accept(item), `touch-suggestion of-${item.kind}`, item.label)));
      keys.scrollLeft = 0;
      return;
    }
    const step = (way: 'undo' | 'redo', name: IconName, can: boolean): HTMLElement => button(way === 'undo' ? 'Undo' : 'Redo', () => this.step(way), 'touch-key', icon(name), !can);
    // The row stays where it is while somebody uses its keys.
    const place = keys.querySelector('.touch-suggestion') ? 0 : keys.scrollLeft;
    keys.replaceChildren(
      step('undo', 'undo', file.history.canUndo), step('redo', 'redo', file.history.canRedo), button('Indent', () => this.insertSign(['tab', '    ']), 'touch-key', icon('indent')),
      ...{ xpp: XPP_SIGNS, sql: SQL_SIGNS, text: TEXT_SIGNS }[file.language].map((sign) => button(sign[0], () => this.insertSign(sign), 'touch-key', sign[0])),
    );
    keys.scrollLeft = place;
  }

  /** What is wrong in this line, or else what goes into the brackets, or what the word means. */
  private showHelp(): void {
    const { file, id, text } = this;
    const at = this.field.selectionStart;
    const ask = `${id} ${at} ${text.length}`;
    this.help.dataset.ask = ask;
    const show = (...content: (Node | string)[]): void => {
      if (this.help.dataset.ask !== ask) return;
      const isOther = this.help.hidden === content.length > 0;
      this.help.hidden = !content.length;
      this.help.replaceChildren(...content);
      // The line with the help takes room from the code.
      if (isOther) this.showCaret();
    };
    if (!file || document.activeElement !== this.field) return show();
    const { line } = positionAt(lineStarts(text), at);
    const error = file.errors.find((d) => d.line <= line && line <= d.endLine);
    clearTimeout(this.helpTimer);
    // A line that is not finished has an error most of the time. So the help for the brackets comes first, and the error after a rest.
    const rest = this.typedAt + 2500 - performance.now();
    const showError = (): void => {
      if (!error) return show();
      const [fix] = this.field.readOnly ? [] : (error.fixes ?? []);
      show(icon(error.code === 'unsupported' ? 'warning' : 'error'), h('span', { class: 'touch-words' }, error.message), ...(fix ? [h('button', { type: 'button', class: 'key small', tabindex: -1, onclick: () => this.apply(fix.edits) }, fix.title)] : []));
    };
    if (file.language !== 'xpp' || (error && rest <= 0)) return showError();
    this.helpTimer = setTimeout(() => void (async () => {
      const call = await this.events.call(id, at);
      const active = call?.params[call.active];
      if (error && this.help.dataset.ask === ask) this.helpTimer = setTimeout(showError, Math.max(0, rest));
      if (error && !active) return showError();
      if (call && active) return show(h('span', { class: 'touch-words' }, h('code', {}, call.title.slice(0, active.from), h('b', {}, call.title.slice(active.from, active.to)), call.title.slice(active.to)), active.help ? ` ${active.help}` : ''));
      const hint = /\w/.test(text.slice(Math.max(0, at - 1), at + 1)) ? await this.events.hint(id, at) : undefined;
      show(...(hint ? [h('span', { class: 'touch-words' }, h('code', {}, hint.title.split('\n')[0]), hint.help ? ` ${hint.help}` : '')] : []));
    })(), 220);
  }

  private helpTimer: ReturnType<typeof setTimeout> | undefined;
  private typedAt = -Infinity;

  /** With the keyboard open, a phone has room only for the code. */
  private watchKeyboard(): void {
    const view = globalThis.visualViewport;
    if (!view) return;
    const [width, height] = [Math.round(view.width), Math.round(view.height * view.scale)];
    if (this.tallest.width !== width) this.tallest = { width, height };
    this.tallest.height = Math.max(this.tallest.height, height);
    const isOpen = document.activeElement === this.field && !this.field.readOnly && height < this.tallest.height - 120;
    const page = document.documentElement;
    if (isOpen) page.style.setProperty('--visible', `${height}px`);
    else page.style.removeProperty('--visible');
    if (isOpen === page.classList.contains('typing')) return;
    page.classList.toggle('typing', isOpen);
    if (isOpen) requestAnimationFrame(() => this.showCaret());
  }
}

/** Something that wants ( ) behind it. */
const isCall = (s: Suggestion): boolean => (s.kind === 'function' || s.kind === 'method') && !/^@@|^CURRENT_/.test(s.label);

function drawLine({ pieces, errors, mark }: { pieces: { text: string; kind: string }[]; errors: { from: number; to: number; isWarning: boolean }[]; mark: string }): HTMLElement {
  const line = h('div', { class: mark ? `touch-line ${mark}` : 'touch-line' });
  let at = 0;
  for (const { text, kind } of pieces) {
    // An error can start in the middle of a piece.
    const cuts = [...new Set([0, text.length, ...errors.flatMap((e) => [e.from - at, e.to - at]).filter((c) => c > 0 && c < text.length)])].sort((a, b) => a - b);
    for (let i = 0; i < cuts.length - 1; i++) {
      const wrong = errors.find((e) => e.from < at + cuts[i + 1] && at + cuts[i] < e.to);
      const className = [kind && `c-${kind}`, wrong && (wrong.isWarning ? 'c-notyet' : 'c-wrong')].filter(Boolean).join(' ');
      const part = text.slice(cuts[i], cuts[i + 1]);
      line.append(className ? h('span', { class: className }, part) : part);
    }
    at += text.length;
  }
  // A mistake at the end of a line has no letter of its own.
  if (errors.some((e) => e.from >= at)) line.append(h('span', { class: 'c-wrong' }, ' '));
  else if (!at) line.append('\u200b');
  return line;
}

import * as monaco from 'monaco-editor/editor/editor.api.js';
import 'monaco-editor/features/register.all.js';
import EditorWorker from 'monaco-editor/editor/editor.worker.js?worker';

import type { Suggestion } from '../engine/complete.ts';
import type { Diagnostic } from '../engine/source.ts';
import { ALL_KEYWORDS, PRIMITIVE_TYPES } from '../engine/words.ts';
import { h } from './dom.ts';
import type { CodeEditor, EditorEvents } from './editor.ts';

(globalThis as { MonacoEnvironment?: monaco.Environment }).MonacoEnvironment = { getWorker: () => new EditorWorker() };

const LANGUAGE = 'xpp';

function registerLanguage(suggest: (model: monaco.editor.ITextModel, offset: number) => Promise<Suggestion[]>): void {
  monaco.languages.register({ id: LANGUAGE });
  monaco.languages.setLanguageConfiguration(LANGUAGE, {
    comments: { lineComment: '//', blockComment: ['/*', '*/'] },
    brackets: [['{', '}'], ['[', ']'], ['(', ')']],
    autoClosingPairs: [
      { open: '{', close: '}' },
      { open: '[', close: ']' },
      { open: '(', close: ')' },
      { open: '"', close: '"', notIn: ['string', 'comment'] },
      { open: "'", close: "'", notIn: ['string', 'comment'] },
    ],
    onEnterRules: [
      { beforeText: /^\s*\/\/\//, action: { indentAction: monaco.languages.IndentAction.None, appendText: '/// ' } },
    ],
    indentationRules: { increaseIndentPattern: /^.*\{[^}"']*$/, decreaseIndentPattern: /^\s*\}/ },
  });
  monaco.languages.setMonarchTokensProvider(LANGUAGE, {
    ignoreCase: true,
    keywords: ALL_KEYWORDS.filter((w) => !PRIMITIVE_TYPES.includes(w) || w === 'void'),
    types: PRIMITIVE_TYPES.filter((t) => t !== 'void'),
    tokenizer: {
      root: [
        [/\/\/.*$/, 'comment'],
        [/\/\*/, 'comment', '@comment'],
        [/#\w+/, 'macro'],
        [/@"[^"]*"|@'[^']*'/, 'string'],
        [/"([^"\\]|\\.)*"/, 'string'],
        [/'([^'\\]|\\.)*'/, 'string'],
        [/["'].*$/, 'string.open'],
        [/[a-z_]\w*(?=\s*::)/, { cases: { '@types': 'type', '@default': 'type.class' } }],
        [/[a-z_]\w*(?=\s*\()/, { cases: { '@keywords': 'keyword', '@types': 'type', '@default': 'function' } }],
        [/[a-z_]\w*/, { cases: { '@keywords': 'keyword', '@types': 'type', '@default': 'identifier' } }],
        [/\d{4}-\d\d?-\d\d?T[\d:]+|\d\d?\\\d\d?\\\d{4}/, 'number'],
        [/0x[\da-f]+|\d+(\.\d+(e[+-]?\d+)?)?u?/, 'number'],
      ],
      comment: [
        [/[^*]+/, 'comment'],
        [/\*\//, 'comment', '@pop'],
        [/\*/, 'comment'],
      ],
    },
  });

  const KINDS: Record<Suggestion['kind'], monaco.languages.CompletionItemKind> = {
    variable: monaco.languages.CompletionItemKind.Variable,
    function: monaco.languages.CompletionItemKind.Function,
    method: monaco.languages.CompletionItemKind.Method,
    class: monaco.languages.CompletionItemKind.Class,
    field: monaco.languages.CompletionItemKind.Field,
    enum: monaco.languages.CompletionItemKind.Enum,
    value: monaco.languages.CompletionItemKind.EnumMember,
    macro: monaco.languages.CompletionItemKind.Constant,
    keyword: monaco.languages.CompletionItemKind.Keyword,
  };
  // Variables of the code come before the words everybody has.
  const ORDER: Record<Suggestion['kind'], string> = { variable: '0', value: '0', macro: '0', field: '1', method: '1', function: '2', class: '3', enum: '3', keyword: '4' };

  monaco.languages.registerCompletionItemProvider(LANGUAGE, {
    triggerCharacters: [':', '.', '#'],
    async provideCompletionItems(model, position, context) {
      const before = model.getLineContent(position.lineNumber).slice(0, position.column - 1);
      if (context.triggerCharacter === ':' && !before.endsWith('::')) return { suggestions: [] };
      const word = model.getWordUntilPosition(position);
      const range = new monaco.Range(position.lineNumber, word.startColumn, position.lineNumber, word.endColumn);
      const items = await suggest(model, model.getOffsetAt(position));
      const open = model.getLineContent(position.lineNumber).charAt(position.column - 1) === '(';
      return {
        suggestions: items.map((item) => {
          const callable = (item.kind === 'function' || item.kind === 'method') && !open;
          return {
            label: item.label,
            kind: KINDS[item.kind],
            detail: item.detail || undefined,
            documentation: item.help,
            sortText: ORDER[item.kind] + item.label.toLowerCase(),
            insertText: callable ? `${item.label}($0)` : item.label,
            insertTextRules: callable ? monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet : undefined,
            range,
          };
        }),
      };
    },
  });
}

function defineTheme(name: string, base: 'vs' | 'vs-dark', c: Record<string, string>): void {
  monaco.editor.defineTheme(name, {
    base,
    inherit: true,
    rules: [
      { token: '', foreground: c.ink },
      { token: 'comment', foreground: c.comment, fontStyle: 'italic' },
      { token: 'keyword', foreground: c.keyword, fontStyle: 'bold' },
      { token: 'type', foreground: c.type },
      { token: 'function', foreground: c.function },
      { token: 'string', foreground: c.string },
      { token: 'number', foreground: c.number },
      { token: 'macro', foreground: c.type },
    ],
    colors: {
      'editor.background': `#${c.surface}`,
      'editor.foreground': `#${c.ink}`,
      'editorLineNumber.foreground': `#${c.faint}`,
      'editorLineNumber.activeForeground': `#${c.ink}`,
      'editor.lineHighlightBackground': `#${c.line}`,
      'editor.lineHighlightBorder': '#00000000',
      'editor.selectionBackground': `#${c.selection}`,
      'editorIndentGuide.background1': `#${c.rule}`,
      'editorWidget.background': `#${c.raised}`,
      'editorWidget.border': `#${c.rule}`,
      'editorSuggestWidget.background': `#${c.raised}`,
      'editorSuggestWidget.border': `#${c.rule}`,
      'editorSuggestWidget.selectedBackground': `#${c.selection}`,
      'editorSuggestWidget.selectedForeground': `#${c.ink}`,
      'editorSuggestWidget.highlightForeground': `#${c.keyword}`,
      'editorSuggestWidget.focusHighlightForeground': `#${c.keyword}`,
      'editorError.foreground': `#${c.error}`,
      'editorWarning.foreground': `#${c.warning}`,
      'editorOverviewRuler.border': '#00000000',
      'scrollbar.shadow': '#00000000',
      focusBorder: `#${c.keyword}`,
    },
  });
}

defineTheme('xpp-light', 'vs', {
  surface: 'ffffff', raised: 'ffffff', ink: '1d2b27', faint: '8a9a94', line: 'f3f7f4', rule: 'd5dfd9', selection: 'cfe6db',
  comment: '5f7069', keyword: '17694e', type: '80560a', function: '29518a', string: 'a03049', number: '29518a', error: 'c23a50', warning: 'a86b00',
});
defineTheme('xpp-dark', 'vs-dark', {
  surface: '1b2624', raised: '22302d', ink: 'dbe6e1', faint: '6b7f78', line: '20302b', rule: '30413c', selection: '2f5548',
  comment: '8ca39a', keyword: '6fcfa8', type: 'e0bd72', function: '9dc0ee', string: 'f2a3ae', number: '9dc0ee', error: 'f08090', warning: 'e2b25c',
});

export class MonacoEditor implements CodeEditor {
  readonly element = h('div', { class: 'monaco-host' });
  private readonly editor: monaco.editor.IStandaloneCodeEditor;
  private readonly models = new Map<string, monaco.editor.ITextModel>();
  private readonly views = new Map<string, monaco.editor.ICodeEditorViewState | null>();
  private readonly events: EditorEvents;
  private id = '';
  /** True while a text from outside goes in, which is not typing. */
  private silent = false;

  constructor(events: EditorEvents) {
    this.events = events;
    registerLanguage((model, offset) => {
      const id = [...this.models].find(([, m]) => m === model)?.[0];
      return id ? events.suggest(id, offset) : Promise.resolve([]);
    });
    this.editor = monaco.editor.create(this.element, {
      model: null,
      automaticLayout: true,
      fontFamily: "'Atkinson Hyperlegible Mono Variable', ui-monospace, monospace",
      fontSize: 15,
      lineHeight: 23,
      minimap: { enabled: false },
      scrollBeyondLastLine: false,
      padding: { top: 12, bottom: 12 },
      renderLineHighlight: 'line',
      stickyScroll: { enabled: false },
      wordBasedSuggestions: 'off',
      fixedOverflowWidgets: true,
      lineNumbersMinChars: 4,
      overviewRulerBorder: false,
      hideCursorInOverviewRuler: true,
      ariaLabel: 'Code',
      quickSuggestions: { other: true, comments: false, strings: false },
    });
    this.editor.onDidChangeCursorPosition(({ position }) => events.cursor(position.lineNumber, position.column));
    // A click in the moment a file opens can miss the text, which is drawn a little later.
    this.element.addEventListener('mousedown', () =>
      setTimeout(() => this.element.contains(document.activeElement) || this.editor.focus()),
    );
    void document.fonts.ready.then(() => monaco.editor.remeasureFonts());
  }

  private model(id: string, text: string): monaco.editor.ITextModel {
    let model = this.models.get(id);
    if (!model) {
      model = monaco.editor.createModel(text, LANGUAGE, monaco.Uri.parse(`xpp:///${id}`));
      model.setEOL(monaco.editor.EndOfLineSequence.LF);
      model.updateOptions({
        tabSize: 4,
        insertSpaces: true,
        bracketColorizationOptions: { enabled: false, independentColorPoolPerBracketType: false },
      });
      const created = model;
      model.onDidChangeContent(() => {
        if (!this.silent) this.events.changed(id, created.getValue());
      });
      this.models.set(id, model);
    }
    return model;
  }

  show(id: string, text: string, readOnly = false): void {
    this.editor.updateOptions({ readOnly, readOnlyMessage: { value: 'This cannot be changed here. The line above the code says what to do.' } });
    if (id === this.id) return;
    if (this.models.has(this.id)) this.views.set(this.id, this.editor.saveViewState());
    this.id = id;
    this.editor.setModel(this.model(id, text));
    this.colourText();
    const view = this.views.get(id);
    if (view) this.editor.restoreViewState(view);
    const at = this.editor.getPosition();
    if (at) this.events.cursor(at.lineNumber, at.column);
  }

  close(id: string): void {
    this.models.get(id)?.dispose();
    this.models.delete(id);
    this.views.delete(id);
    if (this.id === id) this.id = '';
  }

  setText(id: string, text: string): void {
    const model = this.models.get(id);
    if (!model || model.getValue() === text) return;
    this.silent = true;
    // As an edit, so that Ctrl+Z still reaches the text before it.
    model.pushEditOperations([], [{ range: model.getFullModelRange(), text }], () => null);
    this.silent = false;
  }

  setErrors(id: string, errors: Diagnostic[]): void {
    const model = this.models.get(id);
    if (!model) return;
    monaco.editor.setModelMarkers(
      model,
      LANGUAGE,
      errors.map((d) => ({
        message: d.message,
        severity: d.code === 'unsupported' ? monaco.MarkerSeverity.Warning : monaco.MarkerSeverity.Error,
        startLineNumber: d.line,
        startColumn: d.col,
        endLineNumber: d.endLine,
        endColumn: d.endCol,
      })),
    );
  }

  goTo(line: number, col: number): void {
    const position = { lineNumber: line, column: col };
    this.editor.setPosition(position);
    this.editor.revealPositionInCenterIfOutsideViewport(position);
    this.editor.focus();
  }

  focus(): void {
    this.editor.focus();
  }

  setDark(dark: boolean): void {
    monaco.editor.setTheme(dark ? 'xpp-dark' : 'xpp-light');
    this.colourText();
  }

  /**
   * With Monaco 0.58 the open text lost its colours at the first change of the theme, and a new
   * text gets them only when the browser is idle. This call is not part of Monaco's public interface.
   */
  private colourText(): void {
    const model = this.editor.getModel() as { tokenization?: { forceTokenization?(line: number): void }; getLineCount(): number } | null;
    model?.tokenization?.forceTokenization?.(model.getLineCount());
  }
}

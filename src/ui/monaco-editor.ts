import * as monaco from 'monaco-editor/editor/editor.api.js';
import 'monaco-editor/features/register.all.js';
import EditorWorker from 'monaco-editor/editor/editor.worker.js?worker';

import type { Suggestion } from '../engine/complete.ts';
import { lineStarts, positionAt, type Diagnostic, type Fix } from '../engine/source.ts';
import { SQL_KEYWORDS, SQL_TYPES } from '../engine/sql/words.ts';
import { ALL_KEYWORDS, PRIMITIVE_TYPES } from '../engine/words.ts';
import { h } from './dom.ts';
import type { CodeEditor, EditorEvents, ShowOptions } from './editor.ts';
import type { Theme } from './view-state.ts';

(globalThis as { MonacoEnvironment?: monaco.Environment }).MonacoEnvironment = { getWorker: () => new EditorWorker() };

const LANGUAGE = 'xpp';
const SQL = 'tsql';

/** The rest of a text such as "Makes the car faster. <b>" is no markdown. */
const plain = (text: string): string => text.replace(/[\\`*_{}[\]()#+\-!<>|~]/g, '\\$&');
const codeBlock = (code: string): string => `\`\`\`${LANGUAGE}\n${code}\n\`\`\``;

/** Files that "go to definition" can lead to. Monaco wants a text for each of them, the page opens the real file. */
const TARGET = 'xpp-target';

/** Hover, help with parameters, go to definition, marks, renaming, quick fixes and formatting. */
function registerHelp(events: EditorEvents, idOf: (model: monaco.editor.ITextModel) => string | undefined, errorsOf: (id: string) => Diagnostic[]): void {
  const { languages } = monaco;
  const spot = (model: monaco.editor.ITextModel, position: monaco.Position): [string, number] | undefined => {
    const id = idOf(model);
    return id === undefined ? undefined : [id, model.getOffsetAt(position)];
  };
  const rangeOf = (model: monaco.editor.ITextModel, start: number, end: number): monaco.Range => monaco.Range.fromPositions(model.getPositionAt(start), model.getPositionAt(end));

  languages.registerHoverProvider(LANGUAGE, {
    async provideHover(model, position) {
      const at = spot(model, position);
      const hint = at && (await events.hint(...at));
      if (!hint || model.isDisposed()) return null;
      const contents = [codeBlock(hint.title), hint.help && plain(hint.help), hint.example && codeBlock(hint.example)];
      return { range: rangeOf(model, hint.start, hint.end), contents: contents.filter((c) => c !== undefined && c !== '').map((value) => ({ value: value as string })) };
    },
  });

  languages.registerSignatureHelpProvider(LANGUAGE, {
    signatureHelpTriggerCharacters: ['(', ','],
    signatureHelpRetriggerCharacters: [')'],
    async provideSignatureHelp(model, position) {
      const at = spot(model, position);
      const call = at && (await events.call(...at));
      if (!call) return null;
      const parameters = call.params.map((p): monaco.languages.ParameterInformation => ({ label: [p.from, p.to], documentation: p.help }));
      return { value: { signatures: [{ label: call.title, documentation: call.help, parameters }], activeSignature: 0, activeParameter: call.active }, dispose() {} };
    },
  });

  const targets = new Map<string, monaco.editor.ITextModel>();
  languages.registerDefinitionProvider(LANGUAGE, {
    async provideDefinition(model, position) {
      const at = spot(model, position);
      const place = at && (await events.hint(...at))?.place;
      const text = place && events.textOf(place.file);
      if (!place || text === undefined) return null;
      let target = targets.get(place.file);
      if (!target) targets.set(place.file, (target = monaco.editor.createModel(text, 'plaintext', monaco.Uri.from({ scheme: TARGET, path: `/${place.file}` }))));
      else if (target.getValue() !== text) target.setValue(text);
      return { uri: target.uri, range: rangeOf(target, place.start, place.end) };
    },
  });
  monaco.editor.registerEditorOpener({
    openCodeEditor(_source, resource, where) {
      if (resource.scheme !== TARGET) return false;
      const { line, col } = !where ? { line: 1, col: 1 } : 'lineNumber' in where ? { line: where.lineNumber, col: where.column } : { line: where.startLineNumber, col: where.startColumn };
      events.goTo(resource.path.slice(1), line, col);
      return true;
    },
  });

  languages.registerDocumentHighlightProvider(LANGUAGE, {
    async provideDocumentHighlights(model, position) {
      const at = spot(model, position);
      const places = at ? await events.same(...at) : [];
      return model.isDisposed() ? [] : places.map((p) => ({ range: rangeOf(model, p.start, p.end), kind: languages.DocumentHighlightKind.Text }));
    },
  });

  languages.registerRenameProvider(LANGUAGE, {
    async resolveRenameLocation(model, position) {
      const at = spot(model, position);
      const place = at && (await events.hint(...at));
      const nowhere = { range: new monaco.Range(1, 1, 1, 1), text: '', rejectReason: 'Only names that your code declares can change.' };
      if (!place?.place) return nowhere;
      return { range: rangeOf(model, place.start, place.end), text: model.getValue().slice(place.start, place.end) };
    },
    async provideRenameEdits(model, position, to) {
      const at = spot(model, position);
      // The page changes the files itself, because most of them are not open here.
      const rejectReason = at && (await events.rename(...at, to));
      return rejectReason ? { edits: [], rejectReason } : { edits: [] };
    },
  });

  languages.registerCodeActionProvider(LANGUAGE, {
    provideCodeActions(model, range) {
      const id = idOf(model);
      const near = id === undefined ? [] : errorsOf(id).filter((d) => d.fixes && d.line <= range.endLineNumber && range.startLineNumber <= d.endLine);
      const actions = near.flatMap((d) =>
        d.fixes!.map((fix): monaco.languages.CodeAction => ({
          title: fix.title, kind: 'quickfix', isPreferred: true,
          diagnostics: [markerOf(d)],
          edit: { edits: fix.edits.map((e) => ({ resource: model.uri, versionId: undefined, textEdit: { range: rangeOf(model, e.start, e.end), text: e.text } })) },
        })),
      );
      return { actions, dispose() {} };
    },
  });

  languages.registerDocumentFormattingEditProvider(LANGUAGE, {
    async provideDocumentFormattingEdits(model) {
      const before = model.getValue();
      const after = await events.format(before);
      if (after === undefined || model.isDisposed() || model.getValue() !== before) return [];
      const [old, lines] = [before.split('\n'), after.split('\n')];
      return lines.flatMap((text, i) => (text === old[i] ? [] : { range: new monaco.Range(i + 1, 1, i + 1, old[i].length + 1), text }));
    },
  });
}

const markerOf = (d: Diagnostic): monaco.editor.IMarkerData => ({
  message: d.message,
  severity: d.code === 'unsupported' ? monaco.MarkerSeverity.Warning : monaco.MarkerSeverity.Error,
  startLineNumber: d.line, startColumn: d.col, endLineNumber: d.endLine, endColumn: d.endCol,
});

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
    // Many programs have a variable with such a name.
    aggregates: ['count', 'sum', 'avg', 'minof', 'maxof'],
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
        [/[a-z_]\w*/, { cases: { '@aggregates': 'identifier', '@keywords': 'keyword', '@types': 'type', '@default': 'identifier' } }],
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

  monaco.languages.register({ id: SQL });
  monaco.languages.setLanguageConfiguration(SQL, {
    // @name and #name are one word.
    wordPattern: /[@#]{0,2}[\p{L}_][\p{L}\p{N}_@#$]*|\d+(\.\d+)?/u,
    comments: { lineComment: '--', blockComment: ['/*', '*/'] },
    brackets: [['(', ')']],
    autoClosingPairs: [
      { open: '(', close: ')' },
      { open: "'", close: "'", notIn: ['string', 'comment'] },
    ],
    indentationRules: { increaseIndentPattern: /^\s*(BEGIN|BEGIN\s+(TRY|CATCH))\s*$|\([^)]*$/i, decreaseIndentPattern: /^\s*(END\b|\))/i },
  });
  monaco.languages.setMonarchTokensProvider(SQL, {
    ignoreCase: true,
    keywords: [...SQL_KEYWORDS, 'GO', 'PROC', 'TRAN', 'NOCOUNT', 'OFF', 'OPTION', 'MAXRECURSION', 'APPLY', 'EXECUTE', 'RAISERROR'],
    types: SQL_TYPES,
    tokenizer: {
      root: [
        [/--.*$/, 'comment'],
        [/\/\*/, 'comment', '@comment'],
        [/N?'/, 'string', '@string'],
        [/\[[^\]]*\]|"[^"]*"/, 'identifier'],
        [/@@\w+/, 'function'],
        [/[@#]+\w+/, 'macro'],
        [/[a-z_]\w*(?=\s*\()/, { cases: { '@types': 'type', 'left|right|convert|coalesce|nullif': 'function', '@keywords': 'keyword', '@default': 'function' } }],
        [/[a-z_]\w*/, { cases: { '@keywords': 'keyword', '@types': 'type', '@default': 'identifier' } }],
        [/\d+(\.\d+)?(e[+-]?\d+)?/, 'number'],
      ],
      comment: [
        [/[^*]+/, 'comment'],
        [/\*\//, 'comment', '@pop'],
        [/\*/, 'comment'],
      ],
      // A text can go over several lines. Two quotes in a row are one.
      string: [
        [/[^']+/, 'string'],
        [/''/, 'string'],
        [/'/, 'string', '@pop'],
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
    snippet: monaco.languages.CompletionItemKind.Snippet,
  };
  // Variables of the code come before the words everybody has.
  const { InsertAsSnippet } = monaco.languages.CompletionItemInsertTextRule;
  const ORDER: Record<Suggestion['kind'], string> = { variable: '0', value: '0', macro: '0', field: '1', method: '1', function: '2', class: '3', enum: '3', keyword: '4', snippet: '4' };

  monaco.languages.registerCompletionItemProvider([LANGUAGE, SQL], {
    triggerCharacters: [':', '.', '#', '@'],
    async provideCompletionItems(model, position, context) {
      const before = model.getLineContent(position.lineNumber).slice(0, position.column - 1);
      if (context.triggerCharacter === ':' && !before.endsWith('::')) return { suggestions: [] };
      const isSql = model.getLanguageId() === SQL;
      const word = model.getWordUntilPosition(position);
      const range = new monaco.Range(position.lineNumber, word.startColumn, position.lineNumber, word.endColumn);
      const items = await suggest(model, model.getOffsetAt(position));
      const open = model.getLineContent(position.lineNumber).charAt(position.column - 1) === '(';
      // A piece of code replaces the bare word with the same name.
      const snippets = new Set(items.filter((s) => s.kind === 'snippet').map((s) => s.label));
      return {
        suggestions: items.filter((item) => item.kind !== 'keyword' || !snippets.has(item.label)).map((item) => {
          const callable = (item.kind === 'function' || item.kind === 'method') && !open && !/^@@|^CURRENT_/.test(item.label) && !(isSql && item.detail === 'procedure');
          return {
            label: item.label,
            kind: KINDS[item.kind],
            detail: item.detail || undefined,
            documentation: item.insert ? { value: codeBlock(item.insert.replace(/\$\{\d+:([^}]*)\}/g, '$1').replace(/\$\d+/g, '')) } : item.help,
            sortText: ORDER[item.kind] + item.label.toLowerCase(),
            insertText: item.insert ?? (callable ? `${item.label}($0)` : item.label),
            insertTextRules: callable || item.insert ? InsertAsSnippet : undefined,
            // The help with the parameters opens together with the brackets.
            command: callable && !isSql ? { id: 'editor.action.triggerParameterHints', title: '' } : undefined,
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
      { token: 'keyword', foreground: c.keyword },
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
      'editorOverviewRuler.errorForeground': `#${c.error}b0`,
      'editorOverviewRuler.warningForeground': `#${c.warning}b0`,
      'scrollbar.shadow': '#00000000',
      'list.hoverBackground': `#${c.hover}`,
      'editorHoverWidget.background': `#${c.raised}`,
      'editorHoverWidget.border': `#${c.rule}`,
      'editor.wordHighlightTextBackground': `#${c.selection}99`,
      'editor.wordHighlightBackground': `#${c.selection}99`,
      'editorBracketMatch.background': `#${c.selection}`,
      'editorBracketMatch.border': '#00000000',
      'editorIndentGuide.activeBackground1': `#${c.faint}`,
      'editorCursor.foreground': `#${c.keyword}`,
      'editorLightBulb.foreground': `#${c.warning}`,
      'editorLightBulbAutoFix.foreground': `#${c.warning}`,
      'menu.background': `#${c.raised}`,
      'menu.foreground': `#${c.ink}`,
      'menu.selectionBackground': `#${c.selection}`,
      'menu.selectionForeground': `#${c.ink}`,
      'menu.separatorBackground': `#${c.rule}`,
      'widget.shadow': '#00000033',
      'textCodeBlock.background': `#${c.hover}`,
      focusBorder: `#${c.keyword}`,
    },
  });
}

// The surfaces are those of the page (style.css).
defineTheme('xpp-light', 'vs', {
  surface: 'ffffff', raised: 'ffffff', ink: '151a24', faint: '6f7f95', line: 'f1f6fd', rule: 'd8e1ed', selection: 'c9e0fb', hover: 'e9f2fd',
  comment: '55657a', keyword: '2257b5', type: '7440b4', function: '0a7466', string: 'a8390f', number: '9c1f63', error: 'b3202f', warning: '7f5200',
});
defineTheme('xpp-dark', 'vs-dark', {
  surface: '1c171d', raised: '262127', ink: 'd3d3d3', faint: '7f7782', line: '282229', rule: '3f3741', selection: '29466c', hover: '302931',
  comment: '97919d', keyword: '5fff9f', type: 'ffa38f', function: 'ff96fd', string: '77c2ff', number: '9ca2ff', error: 'ef9a94', warning: 'd7cf8b',
});
defineTheme('xpp-red', 'vs-dark', {
  surface: '241214', raised: '2b1618', ink: 'efe5e3', faint: '8f7270', line: '2f191b', rule: '4c2c2e', selection: '5e3337', hover: '3a2022',
  comment: 'a68c89', keyword: 'e2938f', type: 'dba0bd', function: 'e3b487', string: 'a4bcd4', number: 'b0b4e6', error: 'f6ab9b', warning: 'e9c68f',
});

export class MonacoEditor implements CodeEditor {
  readonly element = h('div', { class: 'monaco-host' });
  private readonly editor: monaco.editor.IStandaloneCodeEditor;
  private readonly models = new Map<string, monaco.editor.ITextModel>();
  private readonly views = new Map<string, monaco.editor.ICodeEditorViewState | null>();
  private readonly events: EditorEvents;
  /** The errors of each text, as long as nobody has changed it since the check. */
  private readonly errors = new Map<string, Diagnostic[]>();
  private id = '';
  private readonly breaks = new Map<string, { lines: number[]; marks: string[] }>();
  private stop: { id: string; model: monaco.editor.ITextModel; line: number; isTop: boolean; marks: string[] } | undefined;
  private ghost: monaco.editor.IEditorDecorationsCollection | undefined;
  /** True while a text from outside goes in, which is not typing. */
  private silent = false;

  constructor(events: EditorEvents) {
    this.events = events;
    const idOf = (model: monaco.editor.ITextModel): string | undefined => [...this.models].find(([, m]) => m === model)?.[0];
    registerLanguage((model, offset) => {
      const id = idOf(model);
      return id ? events.suggest(id, offset) : Promise.resolve([]);
    });
    registerHelp(events, idOf, (id) => this.errors.get(id) ?? []);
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
      lineNumbersMinChars: 3,
      glyphMargin: true,
      overviewRulerBorder: false,
      hideCursorInOverviewRuler: true,
      ariaLabel: 'Code',
      quickSuggestions: { other: true, comments: false, strings: false },
      cursorSmoothCaretAnimation: 'on',
      cursorBlinking: 'smooth',
      smoothScrolling: true,
      roundedSelection: true,
      hover: { delay: 350, above: false },
      lightbulb: { enabled: monaco.editor.ShowLightbulbIconMode.OnCode },
      suggest: { localityBonus: true },
    });
    this.editor.onDidChangeCursorPosition(({ position }) => events.cursor(position.lineNumber, position.column));
    this.addMargin();
    // A click in the moment a file opens can miss the text, which is drawn a little later.
    this.element.addEventListener('mousedown', () =>
      setTimeout(() => this.element.contains(document.activeElement) || this.editor.focus()),
    );
    void document.fonts.ready.then(() => monaco.editor.remeasureFonts());
  }

  private model(id: string, text: string, isSql: boolean): monaco.editor.ITextModel {
    let model = this.models.get(id);
    if (!model) {
      model = monaco.editor.createModel(text, isSql ? SQL : LANGUAGE, monaco.Uri.from({ scheme: 'xpp', path: `/${id}` }));
      model.setEOL(monaco.editor.EndOfLineSequence.LF);
      model.updateOptions({
        tabSize: 4,
        insertSpaces: true,
        bracketColorizationOptions: { enabled: false, independentColorPoolPerBracketType: false },
      });
      const created = model;
      model.onDidChangeContent(() => {
        this.errors.delete(id);
        if (this.silent) return;
        this.moveBreaks(id, created);
        this.events.changed(id, created.getValue());
      });
      this.models.set(id, model);
    }
    return model;
  }

  show(id: string, text: string, { readOnly = false, isSql = false }: ShowOptions = {}): void {
    this.editor.updateOptions({ readOnly, readOnlyMessage: { value: 'This cannot be changed here. The line above the code says what to do.' } });
    if (id === this.id) return;
    if (this.models.has(this.id)) this.views.set(this.id, this.editor.saveViewState());
    this.id = id;
    this.editor.setModel(this.model(id, text, isSql));
    this.colourText();
    const view = this.views.get(id);
    if (view) this.editor.restoreViewState(view);
    const at = this.editor.getPosition();
    if (at) this.events.cursor(at.lineNumber, at.column);
  }

  close(id: string): void {
    this.breaks.delete(id);
    if (this.stop?.model === this.models.get(id)) this.stop = undefined;
    this.models.get(id)?.dispose();
    this.models.delete(id);
    this.errors.delete(id);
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
    this.setBreaks(id, this.breaks.get(id)?.lines ?? []);
  }

  setErrors(id: string, errors: Diagnostic[]): void {
    const model = this.models.get(id);
    if (!model) return;
    this.errors.set(id, errors);
    monaco.editor.setModelMarkers(model, LANGUAGE, errors.map(markerOf));
  }

  // ---- breakpoints

  /** The strip on the left of the line numbers, where a click sets a breakpoint. */
  private addMargin(): void {
    const { GUTTER_GLYPH_MARGIN } = monaco.editor.MouseTargetType;
    const lineAt = (e: monaco.editor.IEditorMouseEvent): number | undefined =>
      e.target.type === GUTTER_GLYPH_MARGIN && this.editor.getModel()?.getLanguageId() === LANGUAGE ? e.target.position?.lineNumber : undefined;
    this.ghost = this.editor.createDecorationsCollection();
    let shown: number | undefined;
    const show = (line: number | undefined): void => {
      if (line === shown) return;
      shown = line;
      const isSet = line !== undefined && this.breaks.get(this.id)?.lines.includes(line);
      this.ghost!.set(line === undefined || isSet ? [] : [{ range: new monaco.Range(line, 1, line, 1), options: { glyphMarginClassName: 'break-dot break-ghost' } }]);
    };
    this.editor.onMouseMove((e) => show(lineAt(e)));
    this.editor.onMouseLeave(() => show(undefined));
    this.editor.onMouseDown((e) => {
      const line = lineAt(e);
      if (line === undefined || !e.event.leftButton) return;
      show(undefined);
      this.events.toggleBreak(this.id, line);
    });
  }

  setBreaks(id: string, lines: number[]): void {
    const model = this.models.get(id);
    if (!model) return;
    const { TrackedRangeStickiness: { NeverGrowsWhenTypingAtEdges } } = monaco.editor;
    const marks = model.deltaDecorations(this.breaks.get(id)?.marks ?? [], lines.map((line) => ({
      range: new monaco.Range(line, 1, line, model.getLineMaxColumn(Math.min(line, model.getLineCount()))),
      options: { glyphMarginClassName: 'break-dot', glyphMarginHoverMessage: { value: 'The program pauses here' }, stickiness: NeverGrowsWhenTypingAtEdges },
    })));
    this.breaks.set(id, { lines, marks });
    if (this.stop?.id === id) this.setStop(id, this.stop.line, this.stop.isTop);
  }

  /** The marks of Monaco move with the text. */
  private moveBreaks(id: string, model: monaco.editor.ITextModel): void {
    const own = this.breaks.get(id);
    if (!own?.marks.length) return;
    const lines = [...new Set(own.marks.flatMap((m) => model.getDecorationRange(m)?.startLineNumber ?? []))].sort((a, b) => a - b);
    if (lines.join() === own.lines.join()) return;
    own.lines = lines;
    this.events.breaksMoved(id, lines);
  }

  setStop(id: string, line: number | undefined, isTop = true): void {
    if (this.stop && !this.stop.model.isDisposed()) this.stop.model.deltaDecorations(this.stop.marks, []);
    this.stop = undefined;
    const model = this.models.get(id);
    if (!model || line === undefined || line > model.getLineCount()) return;
    const name = isTop ? 'stop-line' : 'call-line-mark';
    // Monaco draws only one sign per line.
    const sign = `${this.breaks.get(id)?.lines.includes(line) ? 'break-dot ' : ''}${name}-sign`;
    const marks = model.deltaDecorations([], [{ range: new monaco.Range(line, 1, line, 1), options: { isWholeLine: true, className: name, glyphMarginClassName: sign, zIndex: 5 } }]);
    this.stop = { id, model, line, isTop, marks };
  }

  reveal(line: number): void {
    // The first lines on the screen can lie under the bar with the steps.
    const top = this.editor.getVisibleRanges()[0]?.startLineNumber ?? 1;
    if (line < top + 4 && top > 1) this.editor.revealLineInCenter(line);
    else this.editor.revealLineInCenterIfOutsideViewport(line);
  }

  apply(edits: Fix['edits']): void {
    const model = this.editor.getModel();
    if (!model) return;
    const starts = lineStarts(model.getValue());
    this.editor.pushUndoStop();
    this.editor.executeEdits('fix', edits.map(({ start, end, text }) => {
      const [from, to] = [positionAt(starts, start), positionAt(starts, end)];
      return { range: new monaco.Range(from.line, from.col, to.line, to.col), text };
    }));
    this.editor.pushUndoStop();
    this.editor.focus();
  }

  format(): void {
    void this.editor.getAction('editor.action.formatDocument')?.run();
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

  setTheme(theme: Theme): void {
    monaco.editor.setTheme(`xpp-${theme}`);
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

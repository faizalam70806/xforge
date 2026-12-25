// What the page looks like: open tabs, open folders, sizes, theme. Only this browser needs it.
// The page can be open twice. Then each browser tab keeps its own look, and a new one starts with the look saved last.

export type Theme = 'light' | 'dark' | 'red' | 'navy';

export interface ViewState {
  tabs: string[];
  active?: string;
  expanded: string[];
  sidebar: number;
  panel: number;
  /** The lines with a breakpoint, by file. */
  breaks: Record<string, number[]>;
  /** system: light or dark, as the computer has it, until somebody chooses. */
  theme: 'system' | Theme;
}

const KEY = 'xpp-playground.view';
const FIRST: ViewState = { tabs: [], expanded: [], sidebar: 264, panel: 240, breaks: {}, theme: 'system' };

export function loadView(): ViewState {
  try {
    return { ...FIRST, ...(JSON.parse(sessionStorage.getItem(KEY) ?? localStorage.getItem(KEY) ?? '{}') as Partial<ViewState>) };
  } catch {
    return { ...FIRST };
  }
}

export function saveView(view: ViewState): void {
  try {
    const text = JSON.stringify(view);
    sessionStorage.setItem(KEY, text);
    localStorage.setItem(KEY, text);
  } catch {
    // Without storage the page starts with its standard look next time.
  }
}

// What the page looks like: open tabs, open folders, sizes, theme. Only this browser needs it.

export interface ViewState {
  tabs: string[];
  active?: string;
  expanded: string[];
  sidebar: number;
  panel: number;
  theme: 'system' | 'light' | 'dark';
}

const KEY = 'xpp-playground.view';
const FIRST: ViewState = { tabs: [], expanded: [], sidebar: 264, panel: 220, theme: 'system' };

export function loadView(): ViewState {
  try {
    return { ...FIRST, ...(JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<ViewState>) };
  } catch {
    return { ...FIRST };
  }
}

export function saveView(view: ViewState): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(view));
  } catch {
    // Without storage the page starts with its standard look next time.
  }
}

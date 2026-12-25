import type { Theme } from './view-state.ts';

export type CodeColour = 'surface' | 'raised' | 'ink' | 'faint' | 'line' | 'rule' | 'selection' | 'hover' | 'comment' | 'keyword' | 'type' | 'function' | 'string' | 'number' | 'error' | 'warning';

/** The colours of the code. The surfaces are those of the page (style.css). */
export const CODE_COLOURS: Record<Theme, Record<CodeColour, string>> = {
  light: {
    surface: 'ffffff', raised: 'ffffff', ink: '151a24', faint: '6f7f95', line: 'f1f6fd', rule: 'd8e1ed', selection: 'c9e0fb', hover: 'e9f2fd',
    comment: '55657a', keyword: '2257b5', type: '7440b4', function: '0a7466', string: 'a8390f', number: '9c1f63', error: 'b3202f', warning: '7f5200',
  },
  dark: {
    surface: '1c171d', raised: '262127', ink: 'd3d3d3', faint: '7f7782', line: '282229', rule: '3f3741', selection: '29466c', hover: '302931',
    comment: '97919d', keyword: '5fff9f', type: 'ffa38f', function: 'ff96fd', string: '77c2ff', number: '9ca2ff', error: 'ef9a94', warning: 'd7cf8b',
  },
  red: {
    surface: '241214', raised: '2b1618', ink: 'efe5e3', faint: '8f7270', line: '2f191b', rule: '4c2c2e', selection: '5e3337', hover: '3a2022',
    comment: 'a68c89', keyword: 'e2938f', type: 'dba0bd', function: 'e3b487', string: 'a4bcd4', number: 'b0b4e6', error: 'f6ab9b', warning: 'e9c68f',
  },
  navy: {
    surface: '0f1930', raised: '17233f', ink: 'e2e8f3', faint: '71809e', line: '14203b', rule: '2a3959', selection: '2c4473', hover: '1d2b4a',
    comment: '8a99b6', keyword: '93b8ee', type: 'bcb3ec', function: 'e6cb9a', string: '98d0bd', number: 'e6abc2', error: 'f3a49d', warning: 'e8c690',
  },
};

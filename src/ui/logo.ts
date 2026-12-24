// The name of the page: an anvil, and the ++ of X++ flies off it as sparks.
// The word is drawn from Noto Sans Display Condensed Black (OFL), so that the page need not load that font.

import { h } from './dom.ts';

const ANVIL = 'M2 29.500H20V25.500H61V33C52 34 45.500 37.500 45.500 43C45.500 46.500 47.500 48.800 52.500 49.800V57.500H18V49.800C23 48.800 26 46.500 26 43C26 39.800 23.500 38.200 18.500 37.500C10 36.300 4.500 34 2 29.500Z';
const SPARKS = 'M28.7 6.5H34.3V11.7H39.5V17.3H34.3V22.5H28.7V17.3H23.5V11.7H28.7ZM47.7 1.5H53.3V6.7H58.5V12.3H53.3V17.5H47.7V12.3H42.5V6.7H47.7Z';
const XFORGE =
  'M19.48 24.5H12.68L9.69 17.33L6.66 24.5H0L6.05 12.29L0.34 0.22H6.83L9.52 7.19L12 0.22H18.73L13.12 12.29ZM27.96 24.5H21.84V0.22H33.94V5.22H27.96V10.25H33.47V15.25H27.96ZM56.22 12.33Q56.22 18.31 53.83 21.58Q51.43 24.84 46.53 24.84Q41.74 24.84 39.27 21.56Q36.81 18.28 36.81 12.29Q36.81 6.34 39.24 3.1Q41.67 -0.15 46.53 -0.15Q51.46 -0.15 53.84 3.1Q56.22 6.34 56.22 12.33ZM43.23 12.33Q43.23 15.93 44.03 17.78Q44.83 19.64 46.53 19.64Q48.27 19.64 49.03 17.82Q49.8 16 49.8 12.33Q49.8 8.66 49.03 6.8Q48.27 4.95 46.53 4.95Q44.83 4.95 44.03 6.84Q43.23 8.72 43.23 12.33ZM66.84 0.22Q75.41 0.22 75.41 7.4Q75.41 11.68 72.11 13.93L77.55 24.5H70.72L66.81 15.46H66.09V24.5H59.94V0.22ZM66.81 5.09H66.09V10.83H66.74Q67.83 10.83 68.49 10.08Q69.15 9.34 69.15 7.7Q69.15 5.09 66.81 5.09ZM87.86 10.29H96.8V23.38Q93 24.84 88.64 24.84Q84.12 24.84 81.5 21.63Q78.89 18.41 78.89 12.29Q78.89 8.42 80.14 5.65Q81.4 2.88 83.82 1.38Q86.23 -0.12 89.66 -0.12Q91.67 -0.12 93.39 0.31Q95.1 0.73 96.33 1.41L94.56 6.28Q92.38 4.98 89.83 4.98Q87.39 4.98 86.33 6.99Q85.28 9 85.28 12.46Q85.28 16 86.28 17.85Q87.28 19.71 89.05 19.71Q89.43 19.71 89.97 19.64Q90.51 19.57 90.89 19.43V15.18H87.86ZM113.03 24.5H100.86V0.22H113.03V5.22H107.01V9.44H112.59V14.44H107.01V19.43H113.03Z';
const PLUS_PLUS = 'M126.94 10.29H132.07V14.74H126.94V20.73H122.35V14.74H117.22V10.29H122.35V4.2H126.94ZM144.38 10.29H149.52V14.74H144.38V20.73H139.79V14.74H134.66V10.29H139.79V4.2H144.38Z';

function drawing(className: string, viewBox: string, ink: string, ember: string): SVGSVGElement {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', viewBox);
  svg.setAttribute('class', className);
  for (const [d, part] of [[ink, 'ink'], [ember, 'ember']]) {
    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    path.setAttribute('class', part);
    path.setAttribute('d', d);
    svg.append(path);
  }
  return svg;
}

export function logo(): HTMLElement {
  const mark = drawing('mark', '0 0 64 64', ANVIL, SPARKS);
  mark.setAttribute('aria-hidden', 'true');
  const word = drawing('word', '0 0 150.8 25', XFORGE, PLUS_PLUS);
  word.setAttribute('role', 'img');
  word.setAttribute('aria-label', 'XFORGE++');
  return h('h1', { title: 'XFORGE++: write X++ and see what it does' }, mark, word);
}

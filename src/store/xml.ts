// Reads and writes the simple XML of F&O. It knows no DTD, so a file cannot refer to anything outside of itself.

export interface Element {
  name: string;
  attributes: Record<string, string>;
  children: Element[];
  /** The text directly inside, as the CDATA sections and entities mean it. */
  text: string;
}

const NEXT = /<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<!\[CDATA\[([\s\S]*?)\]\]>|<(\/?)([\w:.-]+)((?:\s+[\w:.-]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>|([^<]+)/y;
const ENTITIES: Record<string, string> = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" };

const decode = (text: string): string =>
  text.replace(/&(?:#x([\da-f]{1,6})|#(\d{1,7})|(\w+));/gi, (all, hex?: string, number?: string, name?: string) => {
    if (name) return ENTITIES[name] ?? all;
    const code = hex ? parseInt(hex, 16) : Number(number);
    return code <= 0x10ffff ? String.fromCodePoint(code) : all;
  });

/** Gives back nothing when the text is no XML. */
export function readXml(text: string): Element | undefined {
  const source = text.replace(/^\ufeff/, '');
  const top: Element = { name: '', attributes: {}, children: [], text: '' };
  const open = [top];
  NEXT.lastIndex = 0;
  while (NEXT.lastIndex < source.length) {
    const found = NEXT.exec(source);
    if (!found) return undefined;
    const [, cdata, closing, name, attributes, isEmpty, words] = found;
    const inside = open.at(-1)!;
    if (cdata !== undefined) inside.text += cdata;
    else if (words !== undefined) inside.text += decode(words);
    else if (closing) {
      if (open.length === 1 || inside.name !== name) return undefined;
      open.pop();
    } else if (name) {
      const element: Element = { name, attributes: {}, children: [], text: '' };
      for (const [, key, value] of attributes.matchAll(/([\w:.-]+)\s*=\s*("[^"]*"|'[^']*')/g)) element.attributes[key] = decode(value.slice(1, -1));
      inside.children.push(element);
      if (!isEmpty) open.push(element);
    }
  }
  return open.length === 1 && top.children.length === 1 ? top.children[0] : undefined;
}

export const child = (element: Element | undefined, name: string): Element | undefined => element?.children.find((c) => c.name === name);
export const childrenOf = (element: Element | undefined, list: string, name: string): Element[] => child(element, list)?.children.filter((c) => c.name === name) ?? [];
export const valueOf = (element: Element | undefined, name: string): string | undefined => child(element, name)?.text.trim();

export const encode = (text: string): string => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
/** Code as it is. Only the end of the section cannot stand in it. */
export const cdata = (text: string): string => `<![CDATA[${text.replaceAll(']]>', ']]]]><![CDATA[>')}]]>`;

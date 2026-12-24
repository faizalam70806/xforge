// The examples, from easy to hard. A test runs each of them and compares what it says.

import type { FileKind } from './store/workspace.ts';

export interface ExampleFile {
  name: string;
  /** Without a kind it is a class file. */
  kind?: FileKind;
  text: string;
}

export interface Example {
  title: string;
  /** The first file starts the program. */
  files: ExampleFile[];
  output: string[];
}

export const EXAMPLE_LIST: Example[] = [];

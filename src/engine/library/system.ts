// The Infolog, the session and what an object of the system can do.

import { SYSTEM_ENUM } from '../enums.ts';
import { cutMessages, say, unsupported, type LogLevel, type Value } from '../runtime.ts';
import { BOOLEAN, INT, STR, type Type } from '../types.ts';
import { params, type Builtin } from './builtin.ts';

const EXCEPTION: Type = { k: 'enum', name: 'Exception' };
const text = (v: Value): string => v as string;

/** info, warning and error give back the value of the enum Exception that belongs to them (conformance pF78). */
function message(name: LogLevel, value: number, help: string): Builtin {
  return {
    name,
    global: true,
    params: params(['_txt', STR]),
    returns: EXCEPTION,
    help,
    run: ([t], context) => (say(context, name, text(t)), value),
  };
}

export const SYSTEM: Builtin[] = [
  message('info', SYSTEM_ENUM.Exception.Info, 'Shows a message in the Infolog.'),
  message('warning', SYSTEM_ENUM.Exception.Warning, 'Shows a warning in the Infolog.'),
  message('error', SYSTEM_ENUM.Exception.Error, 'Shows an error in the Infolog. The program goes on, unless you write throw in front.'),
  {
    name: 'checkFailed',
    global: true,
    params: params(['_txt', STR]),
    returns: BOOLEAN,
    help: 'Shows a warning in the Infolog and gives back false.',
    run: ([t], context) => (say(context, 'warning', text(t)), false),
  },
  {
    name: 'infologLine',
    global: true,
    params: [],
    returns: INT,
    help: 'Counts the messages in the Infolog.',
    run: (_, { state }) => state.messages.count,
  },
  {
    name: 'curExt',
    params: [],
    returns: STR,
    help: 'Gives the company the program works in.',
    run: (_, { state }) => state.company,
  },
  {
    name: 'curUserId',
    params: [],
    returns: STR,
    help: 'Gives the user. In the playground this is always Admin.',
    run: () => 'Admin',
  },
  {
    name: 'sessionId',
    params: [],
    returns: INT,
    help: 'Gives the number of the session. In the playground this is always 1.',
    run: () => 1,
  },

  {
    name: 'ttsLevel',
    cls: 'Application',
    instance: true,
    params: [],
    returns: INT,
    help: 'Gives the level of the transaction: 0 outside of one.',
    run: (_, { state }) => state.tts,
  },
  {
    name: 'num',
    cls: 'Info',
    instance: true,
    params: [],
    returns: INT,
    help: 'Counts the messages in the Infolog.',
    run: (_, { state }) => state.messages.count,
  },
  {
    name: 'text',
    cls: 'Info',
    instance: true,
    params: params(['_line', INT]),
    returns: STR,
    help: 'Gives the text of a message in the Infolog. The first one is 1.',
    run: ([, line], { state: { messages, shared } }) => {
      if (shared.prefix) unsupported('infolog.text after setPrefix');
      const at = messages.texts.length - (messages.count - (line as number)) - 1;
      return messages.texts[at] ?? unsupported(`infolog.text for the message ${line}`);
    },
  },
  {
    name: 'clear',
    cls: 'Info',
    instance: true,
    params: params(['_line?', INT]),
    returns: { k: 'void' },
    help: 'Removes the messages of the Infolog behind this number.',
    run: ([, line = 0], context) => (cutMessages(context, line as number), null),
  },
  {
    name: 'currentRetryCount',
    cls: 'xSession',
    params: [],
    returns: INT,
    help: 'Tells how often retry has started the current try again.',
    run: (_, { state }) => state.handlers.at(-1)?.retries ?? 0,
  },
];

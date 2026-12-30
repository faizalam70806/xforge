// The Infolog, the session and what an object of the system can do.

import { SYSTEM_ENUM } from '../enums.ts';
import { cutMessages, say, unsupported, type Box, type Con, type Context, type LogLevel, type Value } from '../runtime.ts';
import { BOOLEAN, CONTAINER, INT, STR, type Type } from '../types.ts';
import { inParts, params, type Builtin } from './builtin.ts';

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

const { Info, Warning, Error: Failed } = SYSTEM_ENUM.Exception;

function levelOf(exception: Value): LogLevel {
  return exception === Info ? 'info' : exception === Warning ? 'warning' : exception === Failed ? 'error' : unsupported('a message with this value of the enum Exception');
}

/** The first element is no message, as in F&O. Each other one is the value of the enum Exception and the text. */
function messages({ state }: Context, from: number, to: number): Con {
  const { count, texts, levels } = state.messages;
  const first = count - texts.length + 1;
  if (from < first || to > count) unsupported(`the messages ${from} to ${to}, because the Infolog has ${count}`);
  const values = [Info, Warning, Failed];
  const items: Value[] = [{ items: [1] }];
  for (let i = from; i <= to; i++) items.push({ items: [{ t: 'enum', v: values[levels[i - first]], e: 'Exception' }, texts[i - first]] });
  return { items };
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
  inParts({ name: 'sleep', params: params(['_duration', INT]), returns: INT, help: 'Waits for so many milliseconds, and gives back how long it was.' }, function* ([duration], { state }) {
    if ((duration as number) < 0) unsupported('sleep with a negative number');
    const from = performance.now();
    state.sleeps = from + (duration as number);
    while (performance.now() < state.sleeps) yield;
    state.sleeps = undefined;
    return Math.floor(performance.now() - from);
  }),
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
    run: ([, line], { state: { messages } }) => {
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
    name: 'line',
    cls: 'Info',
    instance: true,
    params: [],
    returns: INT,
    help: 'Counts the messages in the Infolog.',
    run: (_, { state }) => state.messages.count,
  },
  {
    name: 'add',
    cls: 'Info',
    instance: true,
    params: params(['_exception', EXCEPTION], ['_txt', STR]),
    returns: EXCEPTION,
    help: 'Adds a message: infolog.add(Exception::Warning, "Careful").',
    run: ([, exception, t], context) => (say(context, levelOf(exception), text(t)), exception),
  },
  {
    name: 'infologData',
    cls: 'Info',
    instance: true,
    params: [],
    returns: CONTAINER,
    help: 'Gives all messages. SysInfologEnumerator::newData reads them.',
    run: (_, context) => messages(context, 1, context.state.messages.count),
  },
  {
    name: 'copy',
    cls: 'Info',
    instance: true,
    params: params(['_from', INT], ['_to', INT]),
    returns: CONTAINER,
    help: 'Gives the messages between two numbers. SysInfologEnumerator::newData reads them.',
    run: ([, from, to], context) => messages(context, from as number, to as number),
  },
  {
    name: 'cut',
    cls: 'Info',
    instance: true,
    params: params(['_from?', INT], ['_to?', INT]),
    returns: CONTAINER,
    help: 'Gives all messages and removes them.',
    run: ([, from = 1, to], context) => {
      const { count } = context.state.messages;
      if (from !== 1 || (to !== undefined && to !== count)) unsupported('infolog.cut for only some of the messages');
      const data = messages(context, 1, count);
      cutMessages(context, 0);
      return data;
    },
  },
  {
    name: 'view',
    cls: 'Info',
    instance: true,
    params: params(['_infologData', CONTAINER]),
    returns: { k: 'void' },
    help: 'Shows messages again that infologData, copy or cut gave.',
    run: ([, data], context) => {
      for (const entry of (data as Con).items.slice(1)) {
        const [exception, t] = (entry as Con).items;
        say(context, levelOf((exception as Box).v), t as string);
      }
      return null;
    },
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

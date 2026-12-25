// The window for Dialog and Box. The program waits behind it.

import type { Answer, DialogQuestion, QuestionField } from '../engine/library/dialogs.ts';
import { h, icon } from './dom.ts';

/** A locked field shows its value, and nobody can change it. */
function control(field: QuestionField): HTMLInputElement | HTMLSelectElement {
  const element = inputFor(field);
  if (field.isLocked) element.disabled = true;
  if (field.help) element.title = field.help;
  return element;
}

function inputFor(field: QuestionField): HTMLInputElement | HTMLSelectElement {
  if (field.input === 'choice') {
    const select = h('select', {});
    for (const choice of field.choices!) select.append(h('option', { value: choice.value }, choice.label));
    select.value = field.value;
    return select;
  }
  const input = h('input', {
    type: field.input === 'date' ? 'date' : 'text', inputmode: field.input === 'number' ? 'decimal' : undefined, maxlength: field.length, value: field.value, autocomplete: 'off',
    pattern: field.input === 'number' ? '\\s*-?\\d*\\.?\\d*\\s*' : undefined, title: field.input === 'number' ? 'A number, such as 12.5' : undefined,
  });
  return input;
}

/** Shows what the program asks. Gives back nothing when somebody stops the program instead. */
export function askQuestion(question: DialogQuestion, stopped: AbortSignal): Promise<Answer | undefined> {
  return new Promise((resolve) => {
    const before = document.activeElement as HTMLElement | null;
    const controls = question.fields.map(control);
    const title = question.title || (question.kind === 'dialog' ? 'The program asks' : { info: 'Information', warning: 'Warning', error: 'Stop', question: 'Question' }[question.level]);
    const buttons = question.buttons.map(({ name, label }) =>
      h('button', { type: 'submit', value: name, class: name === question.standard ? 'key strong' : 'key', formnovalidate: name !== 'Ok' }, label),
    );
    const dialog = h(
      'dialog',
      { class: 'dialog question', 'aria-label': title },
      h(
        'form',
        { method: 'dialog' },
        h('h2', {}, title),
        question.text !== '' && h('p', { class: `question-text question-${question.level}` }, question.level !== 'question' && icon(question.level), h('span', {}, question.text)),
        ...question.fields.map((field, i) =>
          field.input === 'group'
            ? h('h3', { class: 'question-group' }, field.label)
            : h('label', { class: 'question-field' }, h('span', {}, field.label), controls[i], field.help !== undefined && h('small', {}, field.help)),
        ),
        h(
          'div',
          { class: 'dialog-buttons' },
          h('button', { type: 'button', class: 'question-stop', onclick: () => dialog.close('stop') }, 'Stop the program'),
          ...buttons,
        ),
      ),
    );
    // Escape is the careful answer: Cancel, else No, else the only button.
    const careful = ['Cancel', 'No', 'Ok'].find((name) => question.buttons.some((b) => b.name === name))!;
    dialog.addEventListener('cancel', (e) => {
      e.preventDefault();
      dialog.close(careful);
    });
    dialog.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter' || !(e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement)) return;
      e.preventDefault();
      buttons.find((b) => b.value === question.standard)!.click();
    });
    const stop = (): void => dialog.close('stop');
    stopped.addEventListener('abort', stop);
    dialog.addEventListener('close', () => {
      stopped.removeEventListener('abort', stop);
      dialog.remove();
      before?.focus();
      const { returnValue: button } = dialog;
      resolve(button === 'stop' ? undefined : { button, values: controls.map((c) => c.value) });
    });
    document.body.append(dialog);
    dialog.showModal();
    (controls.find((c, i) => question.fields[i].input !== 'group' && !c.disabled) ?? buttons.find((b) => b.value === question.standard))?.focus();
  });
}

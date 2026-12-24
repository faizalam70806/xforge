// The sheet beside the code of an exercise: what to do, hints, and what the check says after each run.

import type { Verdict } from '../engine/judge.ts';
import type { Exercise } from '../exercises.ts';
import { h, icon, iconButton } from './dom.ts';

export interface TaskHost {
  /** Opens the exercise before or after this one. */
  open(step: number): void;
  /** Puts the first code back. */
  restart(): void;
}

export interface TaskState {
  exercise: Exercise;
  /** From 1 on. */
  number: number;
  count: number;
  isSolved: boolean;
  verdict?: Verdict;
}

/** `...` is code. */
function words(text: string): (HTMLElement | string)[] {
  return text.split('`').map((part, i) => (i % 2 ? h('code', {}, part) : part)).filter((p) => p !== '');
}

export class TaskView {
  readonly element = h('aside', { class: 'task', 'aria-label': 'Exercise', hidden: true });
  private readonly host: TaskHost;
  /** How many hints somebody has seen, by exercise. One more than there are: the solution too. */
  private readonly seen = new Map<string, number>();
  private state: TaskState | undefined;

  constructor(host: TaskHost) {
    this.host = host;
  }

  show(state: TaskState | undefined): void {
    const isNew = state?.exercise !== this.state?.exercise;
    const hasNews = state?.verdict !== this.state?.verdict && state?.verdict !== undefined;
    this.state = state;
    this.element.hidden = !state;
    if (!state) return;
    this.draw(hasNews);
    if (isNew) {
      this.element.scrollTop = 0;
      this.fold(false);
    } else if (hasNews) {
      this.fold(false);
      const verdict = this.element.querySelector<HTMLElement>('.verdict')!;
      const head = this.element.querySelector<HTMLElement>('.task-head')!;
      // Its first line matters most, and the title can lie over the sheet.
      this.element.scrollTop = Math.max(0, verdict.offsetTop - this.element.offsetTop - head.offsetHeight - 6);
    }
  }

  /** On a phone the sheet can shrink to its first line. */
  fold(isFolded: boolean): void {
    this.element.classList.toggle('folded', isFolded);
    this.element.querySelector('.task-fold')?.setAttribute('aria-expanded', String(!isFolded));
  }

  private draw(hasNews = false): void {
    const { exercise, number, count, isSolved, verdict } = this.state!;
    const seen = this.seen.get(exercise.id) ?? 0;
    const more = (): void => {
      this.seen.set(exercise.id, seen + 1);
      this.draw();
      this.element.querySelector<HTMLElement>('.hints > :last-child')?.scrollIntoView({ block: 'nearest' });
      this.element.querySelector<HTMLElement>('.hint-more')?.focus();
    };
    const label = seen === 0 ? 'Show a hint' : seen < exercise.hints.length ? 'Show another hint' : 'Show a solution';
    this.element.replaceChildren(
      h(
        'div',
        { class: 'task-head' },
        h('h2', {}, exercise.title),
        iconButton('chevron', 'Show or hide the task', () => this.fold(!this.element.classList.contains('folded')), 'task-fold'),
        h(
          'div',
          { class: 'task-steps' },
          h('button', { type: 'button', class: 'icon-button back', 'aria-label': 'The exercise before', title: 'The exercise before', disabled: number === 1, onclick: () => this.host.open(-1) }, icon('chevron')),
          h('span', {}, `${number} of ${count}`),
          h('button', { type: 'button', class: 'icon-button', 'aria-label': 'The next exercise', title: 'The next exercise', disabled: number === count, onclick: () => this.host.open(1) }, icon('chevron')),
        ),
      ),
      h('div', { class: 'task-text' }, ...exercise.task.split('\n\n').map((p) => h('p', {}, ...words(p)))),
      ...(exercise.given ? [h('details', { class: 'given' }, h('summary', {}, `The class ${exercise.given.name}`), h('pre', {}, exercise.given.text.trimEnd()))] : []),
      this.verdict(verdict, isSolved, number === count, hasNews),
      h(
        'div',
        { class: 'hints', 'aria-live': 'polite' },
        ...exercise.hints.slice(0, seen).map((hint) => h('p', { class: 'hint' }, ...words(hint))),
        ...(seen > exercise.hints.length ? [h('pre', { class: 'solution' }, exercise.solution.trimEnd())] : []),
      ),
      h(
        'div',
        { class: 'task-foot' },
        seen <= exercise.hints.length && h('button', { type: 'button', class: 'key small hint-more', onclick: more }, label),
        h('button', { type: 'button', class: 'task-again', onclick: () => this.host.restart() }, 'Start again'),
      ),
    );
  }

  private verdict(verdict: Verdict | undefined, isSolved: boolean, isLast: boolean, hasNews: boolean): HTMLElement {
    if (!verdict) return h('p', { class: 'verdict verdict-none' }, isSolved && icon('check'), isSolved ? 'You have solved this one.' : 'Press Run. It also checks your answer.');
    const { passed, results } = verdict;
    const right = results.filter((r) => r.ok).length;
    const lines = passed ? [] : results.map((r) => h('li', { class: r.ok ? 'right' : 'wrong' }, icon(r.ok ? 'check' : 'close'), h('span', {}, r.title, r.detail !== undefined && h('span', { class: 'detail' }, r.detail))));
    return h(
      'div',
      { class: `verdict ${passed ? 'verdict-passed' : 'verdict-open'}${hasNews ? ' news' : ''}`, role: 'status' },
      h('p', { class: 'verdict-word' }, passed && h('span', { class: 'seal' }, icon('check')), passed ? 'Passed' : results.length === 1 ? 'Not yet' : `Not yet, ${right} of ${results.length} are right`),
      passed
        ? isLast
          ? h('p', {}, 'That was the last exercise. Now write a program of your own.')
          : h('button', { type: 'button', class: 'key strong', onclick: () => this.host.open(1) }, 'Next exercise')
        : h('ul', {}, ...lines),
    );
  }
}
